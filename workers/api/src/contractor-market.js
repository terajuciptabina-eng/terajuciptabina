import { readStagedRecord } from "./records.js";
async function handler(req, res, env) {
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Admin-Key');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ message: 'Method not allowed.' });

  const adminKey = String(env.ADMIN_KEY || env.ADMIN_PASSWORD || "").trim();
  const path='data/contractors/database.json';
  const fakeResponse=(status)=>({status,ok:status>=200&&status<300});
  async function readFile(filePath){
    const accountMatch=filePath.match(/^data\/users\/contractors\/([^/]+)\.json$/);
    if(accountMatch){
      const id=decodeURIComponent(accountMatch[1]).toUpperCase();
      const account=await env.DB.prepare("SELECT id,legacy_account_id,role FROM tw_accounts WHERE (id=? OR legacy_account_id=?) AND role='contractor' LIMIT 1").bind(id,id).first();
      if(!account)return{response:fakeResponse(404),data:null,text:""};
      const rows=(await env.DB.prepare("SELECT chunk_index,chunk_count,payload FROM tw_legacy_record_chunks WHERE account_id=? ORDER BY chunk_index").bind(account.id).all())?.results||[];
      if(!rows.length)return{response:fakeResponse(404),data:null,text:""};
      const count=Number(rows[0].chunk_count);
      if(!Number.isInteger(count)||rows.length!==count||rows.some((x,i)=>Number(x.chunk_index)!==i||Number(x.chunk_count)!==count))return{response:fakeResponse(409),data:null,text:""};
      const text=rows.map(x=>x.payload).join("");
      return{response:fakeResponse(200),data:{sha:"d1:"+account.id,content:Buffer.from(text,"utf8").toString("base64"),encoding:"base64"},text};
    }
    const stored=await readStagedRecord(env,filePath);
    if(!stored)return{response:fakeResponse(404),data:null,text:""};
    return{response:fakeResponse(200),data:{sha:stored.sha,content:Buffer.from(stored.text,"utf8").toString("base64"),encoding:"base64"},text:stored.text};
  }
  async function github(options={}){
    const method=options.method||"GET";
    if(method==="GET")return readFile(path);
    const result=await writeFiles([{path,content:Buffer.from(JSON.parse(options.body||"{}").content||"","base64").toString("utf8")}],"Update contractor market");
    return{response:fakeResponse(result.ok?200:502),data:result.ok?{sha:result.commit}:{message:result.message}};
  }
  async function githubFile(filePath,options={}){
    if(!options.method||options.method==="GET")return readFile(filePath);
    const body=JSON.parse(options.body||"{}");
    const result=await writeFiles([{path:filePath,content:Buffer.from(String(body.content||""),"base64").toString("utf8")}],"Update "+filePath);
    return{response:fakeResponse(result.ok?200:502),data:result.ok?{sha:result.commit}:{message:result.message}};
  }
  async function registeredContractorCountry(id){
    const row=await env.DB.prepare("SELECT id,legacy_account_id,role,country FROM tw_accounts WHERE (id=? OR legacy_account_id=?) AND role='contractor' LIMIT 1").bind(id,id).first();
    if(!row)return{ok:false,country:""};
    return{ok:true,country:String(row.country||"").trim().toUpperCase()};
  }
  const CURRENCY_BY_COUNTRY={MY:"MYR",SG:"SGD",ID:"IDR",TH:"THB",PH:"PHP",VN:"VND",BN:"BND"};
  const MALAYSIAN_STATES=new Set(["johor","kedah","kelantan","melaka","negeri-sembilan","pahang","perak","perlis","pulau-pinang","sabah","sarawak","selangor","terengganu","kuala-lumpur","putrajaya","labuan"]);
  async function enrichContractorMarkets(contractors){
    const result=new Array(contractors.length);let next=0;
    const workers=Array.from({length:Math.min(8,contractors.length)},async()=>{
      while(next<contractors.length){
        const index=next++,contractor=contractors[index];
        const id=String(contractor?.contractorId||contractor?.id||"").trim().toUpperCase();
        const registered=id?await registeredContractorCountry(id):{ok:false,country:""};
        const country=registered.ok&&CURRENCY_BY_COUNTRY[registered.country]?registered.country:"UNVERIFIED";
        result[index]={...contractor,countryCode:country,currency:CURRENCY_BY_COUNTRY[country]||""};
      }
    });
    await Promise.all(workers);return result;
  }
  async function writeFiles(files,message){
    try{
      const statements=[];
      for(const file of files){
        const path=file.path,text=String(file.content||"");
        if(/\.json$/i.test(path))JSON.parse(text);
        const bytes=new TextEncoder().encode(text),digest=await crypto.subtle.digest("SHA-256",bytes),hash=Array.from(new Uint8Array(digest)).map(x=>x.toString(16).padStart(2,"0")).join("");
        const chars=Array.from(text),chunks=[];for(let i=0;i<chars.length;i+=30000)chunks.push(chars.slice(i,i+30000).join(""));if(!chunks.length)chunks.push("");
        const match=path.match(/^data\/users\/contractors\/([^/]+)\.json$/),ownerId=match?decodeURIComponent(match[1]).toUpperCase():"";
        if(ownerId){
          const owner=await env.DB.prepare("SELECT id,role FROM tw_accounts WHERE (id=? OR legacy_account_id=?) AND role='contractor' LIMIT 1").bind(ownerId,ownerId).first();
          if(!owner)throw new Error("Contractor account not found in D1: "+ownerId);
          let record;try{record=JSON.parse(text);}catch{throw new Error("Invalid contractor account JSON: "+ownerId);}
          if(record.role!=="contractor"||String(record.contractorId||"").toUpperCase()!==ownerId)throw new Error("Contractor account identity mismatch: "+ownerId);
          statements.push(env.DB.prepare("DELETE FROM tw_legacy_record_chunks WHERE account_id=?").bind(owner.id));
          for(let i=0;i<chunks.length;i++)statements.push(env.DB.prepare("INSERT INTO tw_legacy_record_chunks(account_id,chunk_index,chunk_count,payload) VALUES(?,?,?,?)").bind(owner.id,i,chunks.length,chunks[i]));
          statements.push(env.DB.prepare("UPDATE tw_accounts SET full_name=?,email=?,country=?,profile_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(String(record.profile?.name||""),String(record.profile?.email||""),String(record.country||"MY"),JSON.stringify(record.profile||{}),owner.id));
          continue;
        }
        const owner=null;
        const type=path==="data/contractors/database.json"?"contractor_market":path.startsWith("data/rates/states/")?"state_rate":"legacy_json";
        statements.push(env.DB.prepare("INSERT INTO tw_app_records(source_path,record_type,owner_account_id,owner_legacy_id,owner_role,planner_type,source_commit_sha,source_sha256,payload_sha256,payload_bytes,chunk_count,migration_status,verified_at,updated_at) VALUES(?,?,?,?,?,NULL,NULL,?,?,?,?, 'active',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) ON CONFLICT(source_path) DO UPDATE SET record_type=excluded.record_type,owner_account_id=excluded.owner_account_id,owner_legacy_id=excluded.owner_legacy_id,owner_role=excluded.owner_role,source_sha256=excluded.source_sha256,payload_sha256=excluded.payload_sha256,payload_bytes=excluded.payload_bytes,chunk_count=excluded.chunk_count,migration_status='active',verified_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP")
          .bind(path,type,owner?.id||null,ownerId||null,ownerId?"contractor":null,hash,hash,bytes.length,chunks.length));
        statements.push(env.DB.prepare("DELETE FROM tw_app_record_chunks WHERE source_path=?").bind(path));
        for(let i=0;i<chunks.length;i++)statements.push(env.DB.prepare("INSERT INTO tw_app_record_chunks(source_path,chunk_index,chunk_count,payload) VALUES(?,?,?,?)").bind(path,i,chunks.length,chunks[i]));
      }
      await env.DB.batch(statements);
      return{ok:true,commit:"cloudflare-d1"};
    }catch(error){return{ok:false,message:error instanceof Error?error.message:"Unable to save D1 contractor market data."};}
  }
  async function atomicWriteFiles(files,message){return writeFiles(files,message);}
  function readPayload() { return typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}); }
  function clean(value, max=500) { return String(value ?? '').trim().slice(0, max); }

  try {
    if (req.method === 'GET') {
      const supplied = clean(req.headers['x-admin-key'] || req.headers['x-admin-password'], 200);
      if (!adminKey || supplied !== adminKey) return res.status(401).json({ message: 'Unauthorized.' });
    }
    const current = await github();
    if (!current.response.ok) return res.status(502).json({ message: current.data?.message || 'Unable to read contractor database.' });
    let database = {};
    try { database = JSON.parse(Buffer.from(current.data?.content || '', 'base64').toString('utf8')); } catch { database = {}; }
    database.schemaVersion = Math.max(2, Number(database.schemaVersion) || 1);
    database.databaseType = database.databaseType || 'contractor-quotation-database';
    database.storage = 'cloudflare-d1';
    database.contractors = Array.isArray(database.contractors) ? database.contractors : [];

    if (req.method === 'GET') {
      const supplied = clean(req.headers['x-admin-key'], 200);
      if (!adminKey || supplied !== adminKey) return res.status(401).json({ message: 'Unauthorized.' });
      database.contractors = await enrichContractorMarkets(database.contractors);
      const market={};
      for(const contractor of database.contractors){
        for(const item of (Array.isArray(contractor.customItems)?contractor.customItems:[])){
          const state=clean(item?.state,80).toLowerCase();
          const planner=clean(item?.plannerType,30).toLowerCase();
          const itemCountry=String(item?.countryCode||contractor.countryCode||'').trim().toUpperCase();
          const itemCurrency=String(item?.currency||contractor.currency||'').trim().toUpperCase();
          if(contractor.countryCode!=='MY'||contractor.currency!=='MYR'||itemCountry!=='MY'||itemCurrency!=='MYR'||!MALAYSIAN_STATES.has(state))continue;
          const key=clean(item?.sourceGlobalId,160);
          const rate=Number(item?.rate), globalRate=Number(item?.globalRate);
          if(!state||!['build','renovation'].includes(planner)||!key||!Number.isFinite(rate)||!Number.isFinite(globalRate))continue;
          if(item?.overrideActive===false||Math.abs(rate-globalRate)<=0.000001)continue;
          const bucketKey=state+'|'+planner+'|'+key;
          if(!market[bucketKey])market[bucketKey]={median:rate,observationCount:0,contractorCount:0,values:[],contractors:{}};
          const bucket=market[bucketKey];
          bucket.values.push(rate);
          bucket.observationCount++;
          bucket.contractors[String(contractor.contractorId||'').toUpperCase()]=true;
        }
      }
      for(const bucket of Object.values(market)){
        bucket.values.sort((a,b)=>a-b);
        const n=bucket.values.length;
        bucket.median=n%2?bucket.values[(n-1)/2]:(bucket.values[n/2-1]+bucket.values[n/2])/2;
        bucket.contractorCount=Object.keys(bucket.contractors).length;
        delete bucket.values; delete bucket.contractors;
      }
      return res.status(200).json({ database, market, generatedAt: new Date().toISOString() });
    }

    const body = readPayload();
    const suppliedAdminKey = clean(req.headers['x-admin-key'], 200);
    const contractorId = clean(body.contractorId, 80).toUpperCase();

    // Hidden admin review action. Contractor capture requests never use this action.
    if (req.method === 'POST' && body.action) {
      if (!adminKey || suppliedAdminKey !== adminKey) return res.status(401).json({ message: 'Unauthorized.' });
      const action = clean(body.action, 30).toLowerCase();
      if (!['approve','reject'].includes(action)) return res.status(400).json({ message: 'Invalid review action.' });
      if (!contractorId) return res.status(400).json({ message: 'contractorId is required.' });
      const state = clean(body.state, 80).toLowerCase();
      const plannerType = clean(body.plannerType, 30).toLowerCase();
      const customItemId = clean(body.customItemId, 160);
      const contractor = database.contractors.find(x => String(x?.contractorId || '').toUpperCase() === contractorId);
      if (!contractor) return res.status(404).json({ message: 'Contractor record not found.' });
      if (action === 'approve') {
        const registered = await registeredContractorCountry(contractorId);
        if (!registered.ok || registered.country !== 'MY') return res.status(409).json({ message: 'Only contractors with a verified Malaysia account can publish rates into the Malaysia State Rate Matrix.' });
      }
      contractor.customItems = Array.isArray(contractor.customItems) ? contractor.customItems : [];
      contractor.marketHistory = Array.isArray(contractor.marketHistory) ? contractor.marketHistory : [];
      const item = contractor.customItems.find(x =>
        String(x?.customItemId || '') === customItemId &&
        String(x?.state || '').toLowerCase() === state &&
        String(x?.plannerType || '').toLowerCase() === plannerType
      );
      if (!item) return res.status(404).json({ message: 'Captured rate observation not found.' });
      if (action === 'approve') {
        if ((item.countryCode && String(item.countryCode).toUpperCase() !== 'MY') || (item.currency && String(item.currency).toUpperCase() !== 'MYR')) return res.status(409).json({ message: 'Captured rate market does not match the Malaysia State Rate Matrix.' });
        if (!MALAYSIAN_STATES.has(state)) return res.status(400).json({ message: 'A valid Malaysia state is required to approve a contractor rate.' });
      }
      const now = new Date().toISOString();
      const previousApprovalStatus = String(item.approvalStatus || 'pending');
      item.approvalStatus = action === 'approve' ? 'approved' : 'rejected';
      item.reviewedAt = now;
      item.reviewedBy = 'admin';
      item.reviewNote = clean(body.note, 1000) || null;

      let stateUpdate = null;
      if (action === 'approve' && state) {
        const statePath = `data/rates/states/${state}.json`;
        const stateFile = await githubFile(statePath);
        if (!stateFile.response.ok) return res.status(502).json({ message: stateFile.data?.message || 'Unable to load State Rate Matrix.' });
        let stateRateSet;
        try { stateRateSet = JSON.parse(Buffer.from(stateFile.data?.content || '', 'base64').toString('utf8')); }
        catch { return res.status(502).json({ message: 'State Rate Matrix is invalid JSON.' }); }

        const sourcePath = String(item.sourceGlobalId || '').replace(/^master-/i,'').trim();
        const pathSlug = value => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');
        const prefix = plannerType === 'renovation' ? 'renovation_rule_' : 'rule_';
        let candidates = Object.keys(stateRateSet.rates || {}).filter(k => k.startsWith(prefix + pathSlug(sourcePath) + '_'));
        if (!candidates.length) {
          const defaultFile = await githubFile('data/rates/default.json');
          if (defaultFile.response.ok) {
            try {
              const defaultSet = JSON.parse(Buffer.from(defaultFile.data?.content || '', 'base64').toString('utf8'));
              candidates = Object.keys(defaultSet.rates || {}).filter(k => k.startsWith(prefix + pathSlug(sourcePath) + '_'));
            } catch {}
          }
        }
        const masterRateKey = clean(body.masterRateKey, 200) || candidates[0] || null;
        if (!masterRateKey) return res.status(400).json({ message: 'Approved rate has no State Rate Matrix key.' });

        stateRateSet.rates = stateRateSet.rates && typeof stateRateSet.rates === 'object' ? stateRateSet.rates : {};
        stateRateSet.rateItems = stateRateSet.rateItems && typeof stateRateSet.rateItems === 'object' ? stateRateSet.rateItems : {};
        const previousRate = Object.prototype.hasOwnProperty.call(stateRateSet.rates, masterRateKey) ? Number(stateRateSet.rates[masterRateKey]) : null;
        const approvedRate = Number(item.rate);
        if (!Number.isFinite(approvedRate) || approvedRate < 0) return res.status(400).json({ message: 'Invalid approved contractor rate.' });
        stateRateSet.rates[masterRateKey] = Math.round(approvedRate * 100) / 100;
        stateRateSet.rateItems[masterRateKey] = {
          ...(stateRateSet.rateItems[masterRateKey] || {}),
          description: String(item.description || stateRateSet.rateItems[masterRateKey]?.description || '').trim(),
          unit: String(item.unit || stateRateSet.rateItems[masterRateKey]?.unit || 'unit').trim(),
          category: 'calculation-rule',
          groupKey: item.groupKey || stateRateSet.rateItems[masterRateKey]?.groupKey || null,
          groupTitle: item.groupTitle || stateRateSet.rateItems[masterRateKey]?.groupTitle || 'Calculation Rules',
          plannerType
        };
        const audit = Array.isArray(stateRateSet.rateHistory) ? stateRateSet.rateHistory : [];
        audit.push({
          masterRateKey,
          description:item.description || null,
          unit:item.unit || null,
          plannerType,
          state,
          previousRate:Number.isFinite(previousRate) ? previousRate : null,
          newRate:Math.round(approvedRate * 100) / 100,
          source:'contractor_approved',
          contractorId,
          customItemId,
          approvedBy:'admin',
          approvedAt:now
        });
        stateRateSet.rateHistory = audit;
        stateRateSet.updatedAt = now;
        stateRateSet.effectiveDate = stateRateSet.effectiveDate || now.slice(0,10);
        stateUpdate = {path:statePath,content:JSON.stringify(stateRateSet,null,2)+'\n',previousRate,masterRateKey,newRate:Math.round(approvedRate*100)/100};
      }

      contractor.marketHistory.push({...item,eventType:action === 'approve' ? 'rate-approved' : 'rate-rejected',capturedAt:now,previousApprovalStatus});
      database.updatedAt = now;
      const databaseContent = JSON.stringify(database, null, 2) + '\n';
      const files = [{path:'data/contractors/database.json',content:databaseContent}];
      if (stateUpdate) files.push({path:stateUpdate.path,content:stateUpdate.content});
      const published = await atomicWriteFiles(files, `${action === 'approve' ? 'Approve' : 'Reject'} contractor rate observation ${customItemId}`);
      if (!published.ok) return res.status(502).json({ message:published.message || 'Unable to save review decision.' });
      return res.status(200).json({ ok:true, action, item, stateRateUpdated:Boolean(stateUpdate), stateRateChange:stateUpdate ? {
        masterRateKey:stateUpdate.masterRateKey,
        previousRate:stateUpdate.previousRate,
        newRate:stateUpdate.newRate
      } : null, commit:published.commit });
    }
    if (!contractorId) return res.status(400).json({ message: 'contractorId is required.' });
    const plannerType = clean(body.plannerType, 30).toLowerCase();
    if (!['build', 'renovation'].includes(plannerType)) return res.status(400).json({ message: 'Invalid plannerType.' });
    const description = clean(body.description, 1000);
    const unit = clean(body.unit, 50) || 'unit';
    const rate = Number(body.rate);
    const isOverride = !!body.sourceGlobalId;
    const state = clean(body.state, 80).toLowerCase();
    if (!description || !Number.isFinite(rate) || rate < 0) return res.status(400).json({ message: 'Description and valid rate are required.' });
    const registered = await registeredContractorCountry(contractorId);
    if (!registered.ok || registered.country !== 'MY') return res.status(409).json({ message: 'Only contractors with a verified Malaysia account can submit rates to the Malaysia State Rate Matrix.' });
    if (isOverride && !MALAYSIAN_STATES.has(state)) return res.status(400).json({ message: 'A valid Malaysia state is required for a rate override.' });

    let contractor = database.contractors.find(x => String(x?.contractorId || '').toUpperCase() === contractorId);
    if (!contractor) { contractor = { contractorId, customItems: [], marketHistory: [] }; database.contractors.push(contractor); }
    contractor.customItems = Array.isArray(contractor.customItems) ? contractor.customItems : [];
    contractor.marketHistory = Array.isArray(contractor.marketHistory) ? contractor.marketHistory : [];

    const now = new Date().toISOString();
    const customItemId = clean(body.customItemId, 120) || `CI-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2,7).toUpperCase()}`;
    const overrideActive = body.overrideActive !== false;
    const globalRate = Number(body.globalRate);
    const item = {
      customItemId, sourceType: isOverride ? 'override' : 'custom', sourceGlobalId: isOverride ? clean(body.sourceGlobalId, 160) : null,
      countryCode: 'MY', currency: 'MYR', plannerType, description, unit, rate: Math.round(rate * 100) / 100,
      globalRate: Number.isFinite(globalRate) ? Math.round(globalRate * 100) / 100 : null,
      rateDelta: Number.isFinite(globalRate) ? Math.round((rate-globalRate)*100)/100 : null,
      rateDeltaPercent: Number.isFinite(globalRate) && globalRate ? Math.round(((rate-globalRate)/globalRate)*10000)/100 : null,
      overrideActive: isOverride ? overrideActive : true,
      state: state || null,
      rateSetId: clean(body.rateSetId, 120) || null,
      approvalStatus: 'pending', reviewedAt: null, reviewedBy: null, reviewNote: null,
      capturedAt: now, category: clean(body.category,80)||'custom',
      groupKey: clean(body.groupKey,120)||null, groupTitle: clean(body.groupTitle,120)||'Custom Items', updatedAt: now
    };
    const index = contractor.customItems.findIndex(x => x.customItemId === item.customItemId && String(x?.state || '').toLowerCase() === item.state && String(x?.plannerType || '').toLowerCase() === item.plannerType);
    if(index>=0){if(isOverride&&!overrideActive)contractor.customItems.splice(index,1);else contractor.customItems[index]={...contractor.customItems[index],...item}}
    else if(!(isOverride&&!overrideActive))contractor.customItems.push(item);
    contractor.marketHistory.push({...item,eventType:isOverride&&!overrideActive?'override-reset':(isOverride?'override-update':'custom-update'),capturedAt:now});
    database.updatedAt=now;

    const content = JSON.stringify(database, null, 2) + '\n';
    const updated = await github({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: `Capture contractor custom item ${contractorId}`, content: Buffer.from(content, 'utf8').toString('base64'), sha: current.data?.sha }) });
    if (!updated.response.ok) return res.status(502).json({ message: updated.data?.message || 'Unable to save contractor custom item.' });
    return res.status(200).json({ ok: true, item, contractorId });
  } catch (error) {
    console.error('contractor market database error:', error);
    return res.status(500).json({ message: 'Unable to process contractor custom item.' });
  }
}

export async function handleContractorMarket(request,env,cors){
  const url=new URL(request.url),headers={};
  for(const [key,value] of request.headers.entries())headers[key.toLowerCase()]=value;
  const req={method:request.method,headers,query:Object.fromEntries(url.searchParams.entries()),body:["GET","HEAD"].includes(request.method)?undefined:await request.json().catch(()=>({}))};
  let statusCode=200;const responseHeaders=new Headers(cors||{});
  const res={setHeader(name,value){responseHeaders.set(name,String(value));return this;},status(code){statusCode=code;return this;},json(value){responseHeaders.set("Content-Type","application/json; charset=utf-8");responseHeaders.set("Cache-Control","no-store");return new Response(JSON.stringify(value),{status:statusCode,headers:responseHeaders});},end(){return new Response(null,{status:statusCode,headers:responseHeaders});}};
  return await handler(req,res,env);
}
