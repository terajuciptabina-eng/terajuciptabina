import { readStagedRecord } from "./records.js";

const STATES=new Set(["johor","kedah","kelantan","melaka","negeri-sembilan","pahang","perak","perlis","pulau-pinang","sabah","sarawak","selangor","terengganu","kuala-lumpur","putrajaya","labuan"]);
function parseRules(source){
  const match=/(?:const|let)\s+rules\s*=\s*\[/.exec(source);
  if(!match)return [];
  const start=source.indexOf("[",match.index);let depth=0,quote="",escaped=false;
  for(let i=start;i<source.length;i++){
    const ch=source[i];
    if(quote){if(escaped)escaped=false;else if(ch==="\\")escaped=true;else if(ch===quote)quote="";continue;}
    if(ch==='"'||ch==="'"){quote=ch;continue;}
    if(ch==="[")depth++;
    else if(ch==="]"&&--depth===0){
      try{return JSON.parse(source.slice(start,i+1));}catch{return [];}
    }
  }
  return [];
}
function accountChunks(record){return record&&typeof record==="object"?record:{};}
async function loadContractor(env,row){
  const rows=(await env.DB.prepare("SELECT chunk_index,chunk_count,payload FROM tw_legacy_record_chunks WHERE account_id=? ORDER BY chunk_index").bind(row.id).all())?.results||[];
  if(!rows.length)return null;
  const count=Number(rows[0].chunk_count);
  if(!Number.isInteger(count)||count<1||rows.length!==count||rows.some((item,index)=>Number(item.chunk_index)!==index||Number(item.chunk_count)!==count))return null;
  try{return accountChunks(JSON.parse(rows.map(item=>item.payload).join("")));}catch{return null;}
}
const norm=value=>String(value||"").trim().toLowerCase().replace(/×/g,"*").replace(/÷/g,"/").replace(/[^a-z0-9]+/g," ").trim();
const slug=value=>String(value||"").toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,"");
const median=values=>{const sorted=values.slice().sort((a,b)=>a-b);if(!sorted.length)return null;const mid=Math.floor(sorted.length/2);return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;};

export async function handleContractorRateMarket(request,env,cors){
  if(request.method!=="GET")return new Response(JSON.stringify({message:"Method not allowed."}),{status:405,headers:cors||{}});
  const supplied=String(request.headers.get("X-Admin-Key")||request.headers.get("X-Admin-Password")||"").trim();
  const expected=String(env.ADMIN_KEY||env.ADMIN_PASSWORD||"").trim();
  if(!expected||supplied!==expected)return new Response(JSON.stringify({message:"Unauthorized."}),{status:401,headers:cors||{}});
  try{
    const rulesRecord=await readStagedRecord(env,"frontend:TerajuWorks/admin-calculation-rules.html");
    if(!rulesRecord)return new Response(JSON.stringify({message:"Global Calculation Rules are not available in D1."}),{status:503,headers:cors||{}});
    const rules=parseRules(rulesRecord.text).map((rule,index)=>Array.isArray(rule)?{index,key:"rule_"+slug(rule[1])+"_"+index,description:String(rule[2]||""),unit:String(rule[6]||""),group:String(rule[0]||"")}:null).filter(Boolean);
    const rows=(await env.DB.prepare("SELECT id,legacy_account_id,role,country FROM tw_accounts WHERE role='contractor' AND country='MY'").all())?.results||[];
    const observations=new Map();
    for(const row of rows){
      const account=await loadContractor(env,row);if(!account)continue;
      const contractorId=String(account.contractorId||row.legacy_account_id||row.id).trim().toUpperCase();
      if(!contractorId||String(account.country||row.country||"").trim().toUpperCase()!=="MY")continue;
      for(const plannerType of ["build","renovation"]){
        const records=Array.isArray(account.plannerRecords?.[plannerType])?account.plannerRecords[plannerType]:[];
        for(const record of records){
          if(String(record?.state||"").toLowerCase()!=="final")continue;
          const plannerState=record?.plannerState||{};
          const countries=[record?.countryCode,plannerState?.projectCountry?.countryCode,plannerState?.countryCode].map(v=>String(v||"").trim().toUpperCase()).filter(Boolean);
          const currencies=[record?.currency,plannerState?.currency,plannerState?.projectCountry?.currency].map(v=>String(v||"").trim().toUpperCase()).filter(Boolean);
          if(!countries.length||countries.some(v=>v!=="MY")||!currencies.length||currencies.some(v=>v!=="MYR"))continue;
          const state=String(plannerState.projectState||plannerState.rateSetId||record?.project?.state||"").trim().toLowerCase();
          if(!STATES.has(state))continue;
          const rates=plannerState.rates&&typeof plannerState.rates==="object"?plannerState.rates:{};
          const updatedAt=String(record?.updatedAt||plannerState?.rateSnapshotAt||record?.createdAt||"");
          for(const rule of rules){
            const value=Number(rates[rule.key]);if(!Number.isFinite(value)||value<=0)continue;
            const key=state+"|"+plannerType+"|"+rule.key;
            if(!observations.has(key))observations.set(key,{state,plannerType,ruleKey:rule.key,values:[],contractors:new Set(),latestAt:""});
            const item=observations.get(key);item.values.push(value);item.contractors.add(contractorId);if(updatedAt>item.latestAt)item.latestAt=updatedAt;
          }
        }
      }
    }
    const market={};
    for(const item of observations.values()){
      const values=item.values,m=median(values),key=item.state+"|"+item.plannerType+"|"+item.ruleKey;
      market[key]={state:item.state,plannerType:item.plannerType,ruleKey:item.ruleKey,median:m==null?null:Math.round(m*100)/100,min:Math.round(Math.min(...values)*100)/100,max:Math.round(Math.max(...values)*100)/100,observationCount:values.length,contractorCount:item.contractors.size,latestAt:item.latestAt||null};
    }
    return new Response(JSON.stringify({schemaVersion:1,source:"final contractor quotation rate snapshots",methodology:"Median of positive contractor-submitted rates grouped by state, planner and Global Calculation Rules item. Individual contractor identity is not returned.",market}),{status:200,headers:{...Object.fromEntries(new Headers(cors||{})),"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
  }catch(error){
    console.error("D1 contractor rate market failed",error instanceof Error?error.message:String(error));
    return new Response(JSON.stringify({message:"Unable to build contractor market rate signal."}),{status:502,headers:cors||{}});
  }
}
