import { readStagedRecord, writeStagedRecord } from "./records.js";

const DIAL_CODES={MY:"60",SG:"65",ID:"62",TH:"66",PH:"63",VN:"84",BN:"673"};
const response=(body,status=200,cors={})=>new Response(JSON.stringify(body),{status,headers:{...Object.fromEntries(new Headers(cors)), "Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
function phoneMatchesCountry(value,country){
  const raw=String(value||"").trim();if(!raw)return true;
  const digits=raw.replace(/\D/g,""),dial=DIAL_CODES[country];if(!dial)return false;
  const normalized=raw.startsWith("+")?digits:(digits.startsWith(dial)?digits:dial+digits.replace(/^0+/,""));
  if(!normalized.startsWith(dial)||normalized.length-dial.length<7||normalized.length-dial.length>12)return false;
  return !/^(\d)\1+$/.test(normalized.slice(dial.length));
}
function accountId(row){return String(row.legacy_account_id||row.id).trim().toUpperCase();}
async function loadRecord(env,row){
  const rows=(await env.DB.prepare("SELECT chunk_index,chunk_count,payload FROM tw_legacy_record_chunks WHERE account_id=? ORDER BY chunk_index").bind(row.id).all())?.results||[];
  if(!rows.length)return null;
  const count=Number(rows[0].chunk_count);
  if(!Number.isInteger(count)||count<1||rows.length!==count||rows.some((item,index)=>Number(item.chunk_index)!==index||Number(item.chunk_count)!==count))throw new Error("Account data chunks are incomplete.");
  const record=JSON.parse(rows.map(item=>item.payload).join(""));
  if(record.role!==row.role||String(record[row.role==="homeowner"?"homeownerId":"contractorId"]||"").toUpperCase()!==accountId(row))throw new Error("Account record identity mismatch.");
  return record;
}
async function saveRecord(env,row,record){
  const text=JSON.stringify(record,null,2)+"\n",chars=Array.from(text),chunks=[];
  for(let i=0;i<chars.length;i+=120000)chunks.push(chars.slice(i,i+120000).join(""));
  if(!chunks.length)chunks.push("");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM tw_legacy_record_chunks WHERE account_id=?").bind(row.id),
    ...chunks.map((payload,index)=>env.DB.prepare("INSERT INTO tw_legacy_record_chunks(account_id,chunk_index,chunk_count,payload) VALUES(?,?,?,?)").bind(row.id,index,chunks.length,payload)),
    env.DB.prepare("UPDATE tw_accounts SET full_name=?,email=?,country=?,profile_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(String(record.profile?.name||row.full_name),String(record.profile?.email||row.email),String(record.country||row.country||"MY"),JSON.stringify(record.profile||{}),row.id)
  ]);
}
async function findAccount(env,role,id){
  return env.DB.prepare("SELECT id,legacy_account_id,role,full_name,email,phone,country,profile_json,created_at,updated_at,email_verified_at FROM tw_accounts WHERE (id=? OR legacy_account_id=?) AND role=? LIMIT 1").bind(id,id,role).first();
}
async function adminAuthorized(request,env){
  const username=String(env.ADMIN_USERNAME||"admin").trim();
  const password=String(env.ADMIN_PASSWORD||env.ADMIN_KEY||"").trim();
  const suppliedUser=String(request.headers.get("X-Admin-Username")||"").trim();
  const suppliedPass=String(request.headers.get("X-Admin-Password")||request.headers.get("X-Admin-Key")||"").trim();
  return Boolean(password&&suppliedPass===password&&(!suppliedUser||suppliedUser===username));
}
async function bridgeAuth(request,env,path,method,body){
  if(!env.AUTH_PROXY_SECRET||!env.AUTH||typeof env.AUTH.fetch!=="function")return response({ok:false,message:"Auth Worker bridge is not configured."},503);
  return env.AUTH.fetch("https://auth.hellogomogie.com"+path,{method,headers:{"X-Teraju-Admin-Bridge":env.AUTH_PROXY_SECRET,"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});
}

export async function handleAdmin(request,env,cors){
  const url=new URL(request.url),query=url.searchParams;
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers:cors||{}});
  if(!["GET","POST","PUT","DELETE"].includes(request.method))return response({message:"Method not allowed."},405,cors);
  const publicMode=String(query.get("public")||"");
  if(publicMode==="investor-insights"){
    const counts=await env.DB.prepare("SELECT COUNT(*) AS total,SUM(CASE WHEN role='homeowner' THEN 1 ELSE 0 END) AS homeowners,SUM(CASE WHEN role='contractor' THEN 1 ELSE 0 END) AS contractors FROM tw_accounts").first();
    return response({ok:true,source:"Cloudflare D1",registeredAccounts:Number(counts?.total)||0,homeowners:Number(counts?.homeowners)||0,contractors:Number(counts?.contractors)||0,generatedAt:new Date().toISOString()},200,cors);
  }
  if(publicMode==="arqenvo-visitor-insights"){
    if(!["GET","POST"].includes(request.method))return response({ok:false,message:"Method not allowed."},405,cors);
    const path="data/analytics/arqenvo-visitors.json";
    try{
      const stored=await readStagedRecord(env,path);
      if(!stored)return response({ok:false,message:"Visitor analytics have not been migrated to D1."},503,cors);
      const stats=JSON.parse(stored.text);
      if(!stats||typeof stats!=="object"||Array.isArray(stats))return response({ok:false,message:"Visitor analytics record is invalid."},409,cors);
      if(!stats.daily||typeof stats.daily!=="object"||Array.isArray(stats.daily))stats.daily={};
      if(!stats.locations||typeof stats.locations!=="object"||Array.isArray(stats.locations))stats.locations={};
      const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kuala_Lumpur",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
      if(request.method==="POST"){
        stats.totalVisitors=Math.max(0,Number(stats.totalVisitors)||0)+1;
        stats.daily[today]=Math.max(0,Number(stats.daily[today])||0)+1;
        const clean=value=>String(value||"").replace(/[<>\r\n]/g,"").trim().slice(0,80);
        const cf=request.cf||{};
        const label=[clean(cf.city),clean(cf.region),clean(cf.country)].filter(Boolean).join(", ")||"Unknown";
        stats.locations[label]=Math.max(0,Number(stats.locations[label])||0)+1;
        await writeStagedRecord(env,path,JSON.stringify(stats,null,2)+"\n",{recordType:"visitor_analytics"});
      }
      return response({ok:true,totalVisitors:Math.max(0,Number(stats.totalVisitors)||0),todayVisitors:Number(stats.daily[today])||0,daily:stats.daily,locations:stats.locations,generatedAt:new Date().toISOString(),timezone:"Asia/Kuala_Lumpur"},200,cors);
    }catch(error){
      console.error("D1 visitor analytics error",error instanceof Error?error.message:String(error));
      return response({ok:false,message:"Unable to load visitor insights."},500,cors);
    }
  }
  if(!await adminAuthorized(request,env))return response({message:"Unauthorized."},401,cors);
  if(String(query.get("payment-methods")||"")==="1"){
    const key="detail_estimate";
    if(request.method==="GET"){
      let row=null;
      try{row=await env.DB.prepare("SELECT mode,updated_at,updated_by FROM tw_payment_gateway_settings WHERE setting_key=?").bind(key).first();}
      catch(error){return response({ok:false,message:"Payment environment settings are not yet available. Apply the D1 migration first."},503,cors);}
      return response({ok:true,setting:key,mode:row?.mode==="live"?"live":"sandbox",updatedAt:row?.updated_at||null,updatedBy:row?.updated_by||null,sandboxConfigured:Boolean(env.TOYYIBPAY_SANDBOX_SECRET_KEY&&env.TOYYIBPAY_SANDBOX_CATEGORY_CODE),liveConfigured:Boolean(env.TOYYIBPAY_DETAIL_LIVE_SECRET_KEY&&env.TOYYIBPAY_DETAIL_LIVE_CATEGORY_CODE),sandboxEndpoint:"https://dev.toyyibpay.com",liveEndpoint:"https://toyyibpay.com"},200,cors);
    }
    if(request.method==="PUT"){
      const body=await request.json().catch(()=>({}));
      const mode=String(body.mode||"").trim().toLowerCase();
      if(!["sandbox","live"].includes(mode))return response({ok:false,message:"Select Sandbox or Live."},400,cors);
      if(mode==="live"&&body.confirmLive!==true)return response({ok:false,message:"Explicit Live confirmation is required."},400,cors);
      if(mode==="live"&&(!env.TOYYIBPAY_DETAIL_LIVE_SECRET_KEY||!env.TOYYIBPAY_DETAIL_LIVE_CATEGORY_CODE))return response({ok:false,message:"ToyyibPay Live credentials are not configured. Live mode was not activated."},409,cors);
      if(mode==="sandbox"&&(!env.TOYYIBPAY_SANDBOX_SECRET_KEY||!env.TOYYIBPAY_SANDBOX_CATEGORY_CODE))return response({ok:false,message:"ToyyibPay Sandbox credentials are not configured. Sandbox mode was not changed."},409,cors);
      const username=String(request.headers.get("X-Admin-Username")||"admin").trim();
      await env.DB.prepare("INSERT INTO tw_payment_gateway_settings(setting_key,mode,updated_at,updated_by) VALUES(?,?,CURRENT_TIMESTAMP,?) ON CONFLICT(setting_key) DO UPDATE SET mode=excluded.mode,updated_at=CURRENT_TIMESTAMP,updated_by=excluded.updated_by").bind(key,mode,username).run();
      const saved=await env.DB.prepare("SELECT mode,updated_at,updated_by FROM tw_payment_gateway_settings WHERE setting_key=?").bind(key).first();
      if(saved?.mode!==mode)return response({ok:false,message:"Payment environment change could not be verified in D1."},500,cors);
      return response({ok:true,mode:saved.mode,updatedAt:saved.updated_at,updatedBy:saved.updated_by,message:"Detail Cost Estimate payment environment updated."},200,cors);
    }
    return response({ok:false,message:"Method not allowed."},405,cors);
  }

  if(String(query.get("permanent-account-delete")||"")==="1"){
    if(request.method!=="DELETE")return response({ok:false,message:"DELETE method required."},405,cors);
    const body=await request.json().catch(()=>({}));
    const role=String(body.role||"").toLowerCase(),id=String(body.id||"").trim().toUpperCase();
    if(!["homeowner","contractor"].includes(role)||!id||!id.startsWith(role==="homeowner"?"HME-":"CTR-"))return response({ok:false,message:"Valid account ID and role are required."},400,cors);
    const upstream=await bridgeAuth(request,env,"/admin/accounts/delete","DELETE",{id,role});
    const payload=await upstream.json().catch(()=>({}));
    return response(payload,upstream.status,cors);
  }
  if(String(query.get("legacy-migration")||"")==="1"){
    const action=String(query.get("action")||"status");
    const allowed=(action==="status"&&request.method==="GET")||(["settings","notify"].includes(action)&&request.method==="POST");
    if(!allowed)return response({message:"Unsupported legacy migration action."},405,cors);
    const body=request.method==="POST"?await request.json().catch(()=>({})):undefined;
    const upstream=await bridgeAuth(request,env,"/admin/legacy/"+action,request.method,body);
    const payload=await upstream.json().catch(()=>({}));
    return response(payload,upstream.status,cors);
  }
  if(String(query.get("development-log")||"")==="1"){
    const path="data/development-log.json";
    const stored=await readStagedRecord(env,path);
    let items=[];
    if(stored){try{const parsed=JSON.parse(stored.text);items=Array.isArray(parsed)?parsed:[];}catch{return response({message:"Development log D1 data is invalid."},409,cors);}}
    if(request.method==="GET"){
      const status=String(query.get("status")||"").trim().toLowerCase(),module=String(query.get("module")||"").trim().toLowerCase(),search=String(query.get("q")||"").trim().toLowerCase();
      items=items.filter(item=>(!status||String(item.status||"").toLowerCase()===status)&&(!module||String(item.module||"").toLowerCase()===module)&&(!search||JSON.stringify(item).toLowerCase().includes(search))).sort((a,b)=>String(b.updatedAt||b.date||"").localeCompare(String(a.updatedAt||a.date||"")));
      return response({ok:true,items,generatedAt:new Date().toISOString()},200,cors);
    }
    const body=await request.json().catch(()=>({}));
    if(request.method==="POST"){
      const title=String(body.title||"").trim(),summary=String(body.summary||"").trim();
      if(!title||!summary)return response({message:"Title and summary are required."},400,cors);
      const now=new Date().toISOString(),item={id:String(body.id||("DEV-"+Date.now().toString(36).toUpperCase())).trim(),date:String(body.date||now.slice(0,10)).trim(),title,module:String(body.module||"General").trim(),status:String(body.status||"In Progress").trim(),summary,details:String(body.details||"").trim(),commit:String(body.commit||"").trim(),updatedAt:now};
      const index=items.findIndex(x=>String(x.id)===item.id);if(index>=0)items[index]=item;else items.unshift(item);
      const saved=await writeStagedRecord(env,path,JSON.stringify(items,null,2)+"\n",{recordType:"development_log"});
      return response({ok:true,item,sha:saved.sha},200,cors);
    }
    if(request.method==="DELETE"){
      const id=String(body.id||"").trim();if(!id)return response({message:"Development log ID is required."},400,cors);
      const next=items.filter(x=>String(x.id)!==id);if(next.length===items.length)return response({message:"Development log not found."},404,cors);
      const saved=await writeStagedRecord(env,path,JSON.stringify(next,null,2)+"\n",{recordType:"development_log"});
      return response({ok:true,id,sha:saved.sha},200,cors);
    }
  }
  if(request.method==="POST"&&String(query.get("normalize-unverified-country")||"")==="1"){
    const rows=(await env.DB.prepare("SELECT id,legacy_account_id,role,full_name,email,country,created_at,updated_at FROM tw_accounts").all())?.results||[];
    const results={updated:0,alreadyMalaysia:0,validOtherCountry:0,failed:0};
    for(const row of rows){
      try{
        const record=await loadRecord(env,row);if(!record){results.failed++;continue;}
        const raw=String(record.country??"").trim().toUpperCase();
        if(raw==="MY"){results.alreadyMalaysia++;continue;}
        if(raw&&!["UNVERIFIED","UNKNOWN","N/A","NA"].includes(raw)){results.validOtherCountry++;continue;}
        if(!phoneMatchesCountry(record.profile?.phone,"MY")){results.failed++;continue;}
        record.country="MY";record.updatedAt=new Date().toISOString();await saveRecord(env,row,record);results.updated++;
      }catch{results.failed++;}
    }
    return response({ok:true,message:"Unverified country records normalized to Malaysia.",...results,generatedAt:new Date().toISOString()},200,cors);
  }

  const roleFilter=String(query.get("role")||"").toLowerCase(),search=String(query.get("q")||"").trim().toLowerCase(),includeRecords=String(query.get("records")||"")==="1",detailId=String(query.get("id")||"").trim().toUpperCase();
  const roles=roleFilter==="homeowner"||roleFilter==="contractor"?[roleFilter]:["homeowner","contractor"];
  if(detailId){
    for(const role of roles){
      const row=await findAccount(env,role,detailId);if(!row)continue;
      const record=await loadRecord(env,row);if(!record)return response({message:"Account application data is not available in D1."},409,cors);
      return response({ok:true,account:{id:detailId,role,country:record.country||row.country||"MY",profile:record.profile||{},createdAt:record.createdAt||row.created_at||"",updatedAt:record.updatedAt||row.updated_at||"",state:record.state||"active"}},200,cors);
    }
    return response({message:"User not found."},404,cors);
  }
  if(request.method==="PUT"){
    const body=await request.json().catch(()=>({})),role=String(body.role||"").toLowerCase(),id=String(body.id||"").trim().toUpperCase();
    if(!["homeowner","contractor"].includes(role)||!id)return response({message:"Valid role and account ID are required."},400,cors);
    const row=await findAccount(env,role,id);if(!row)return response({message:"User not found."},404,cors);
    const record=await loadRecord(env,row);if(!record)return response({message:"Account application data is not available in D1."},409,cors);
    const requestedCountry=String(body.country||record.country||row.country||"MY").trim().toUpperCase();
    if(!Object.prototype.hasOwnProperty.call(DIAL_CODES,requestedCountry))return response({message:"Select a supported account country before saving."},400,cors);
    const incoming=body.profile&&typeof body.profile==="object"?body.profile:{},profile=record.profile&&typeof record.profile==="object"?record.profile:{};
    const next={...profile,...incoming,name:String(incoming.name??profile.name??"").trim(),email:String(incoming.email??profile.email??"").trim(),phone:String(incoming.phone??profile.phone??"").trim()};
    if(!next.name)return response({message:"Profile name is required."},400,cors);
    if(!phoneMatchesCountry(next.phone,requestedCountry))return response({message:"The account phone number does not match the selected country."},400,cors);
    record.profile=next;record.country=requestedCountry;record.updatedAt=new Date().toISOString();
    await saveRecord(env,row,record);
    return response({ok:true,id,role,profile:next,updatedAt:record.updatedAt,message:"Profile updated."},200,cors);
  }
  if(request.method==="DELETE")return response({message:"Use permanent-account-delete=1 to remove an account and its linked authentication data."},405,cors);

  const placeholders=roles.map(()=>"?").join(",");
  const rows=(await env.DB.prepare("SELECT id,legacy_account_id,role,full_name,email,phone,country,legacy_status,created_at,updated_at FROM tw_accounts WHERE role IN ("+placeholders+") ORDER BY updated_at DESC").bind(...roles).all())?.results||[];
  const accounts=[];
  for(const row of rows){
    const id=accountId(row);let record=null;
    try{record=await loadRecord(env,row);}catch(error){console.error("Admin account data read failed",id,error instanceof Error?error.message:String(error));}
    if(!record&&String(row.legacy_status||"")==="new"){
      record={
        schemaVersion:1,recordType:"user-account",storage:"cloudflare-d1",role:row.role,country:String(row.country||"MY").toUpperCase(),
        [row.role==="homeowner"?"homeownerId":"contractorId"]:id,
        profile:{name:String(row.full_name||""),email:String(row.email||"").toLowerCase(),phone:String(row.phone||"")},
        auth:{mode:"cloudflare-auth",passwordStored:false},state:"active",plannerRecords:{build:[],renovation:[]},
        createdAt:row.created_at||new Date().toISOString(),updatedAt:new Date().toISOString()
      };
      try{await saveRecord(env,row,record);}catch(error){console.error("Admin first-use account provisioning failed",id,error instanceof Error?error.message:String(error));record=null;}
    }
    if(!record)continue;
    const build=Array.isArray(record.plannerRecords?.build)?record.plannerRecords.build:[],renovation=Array.isArray(record.plannerRecords?.renovation)?record.plannerRecords.renovation:[];
    const summary={role:row.role,id,country:record.country||row.country||"MY",name:record.profile?.name||row.full_name||"",email:record.profile?.email||row.email||"",phone:record.profile?.phone||"",state:record.state||"",quotationRunningNumber:record.quotationRunningNumber||0,buildCount:build.length,renovationCount:renovation.length,estimateNumbers:[...build,...renovation].map(q=>String(q?.estimateNumber||"").trim()).filter(Boolean),updatedAt:record.updatedAt||row.updated_at||"",createdAt:record.createdAt||row.created_at||""};
    if(search&&![summary.id,summary.name,summary.email,summary.phone].some(v=>String(v).toLowerCase().includes(search)))continue;
    accounts.push(includeRecords?{...summary,plannerRecords:record.plannerRecords||{build:[],renovation:[]}}:summary);
  }
  const quotationCount=accounts.reduce((sum,item)=>sum+item.buildCount+item.renovationCount,0);
  return response({repo:"cloudflare-d1",generatedAt:new Date().toISOString(),counts:{accounts:accounts.length,quotations:quotationCount},accounts},200,cors);
}
