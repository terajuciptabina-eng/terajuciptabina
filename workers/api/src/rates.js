import { readStagedRecord, writeStagedRecord } from "./records.js";

const STATES = {
  johor: "Johor", kedah: "Kedah", kelantan: "Kelantan", melaka: "Melaka",
  "negeri-sembilan": "Negeri Sembilan", pahang: "Pahang", perak: "Perak", perlis: "Perlis",
  "pulau-pinang": "Pulau Pinang", sabah: "Sabah", sarawak: "Sarawak", selangor: "Selangor",
  terengganu: "Terengganu", "kuala-lumpur": "Kuala Lumpur", putrajaya: "Putrajaya", labuan: "Labuan"
};
const json=(body,status,cors)=>new Response(JSON.stringify(body),{status,headers:{...Object.fromEntries(new Headers(cors||{})),"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
const norm=v=>String(v||"").toLowerCase().replace(/×/g,"*").replace(/÷/g,"/").replace(/[^a-z0-9]+/g," ").trim();
const slug=v=>String(v||"").toLowerCase().replace(/[^a-z0-9]+/g,"_").replace(/^_|_$/g,"");
function extractRules(source){
  const match=/(?:const|let)\s+rules\s*=\s*\[/.exec(source);if(!match)return[];
  const start=source.indexOf("[",match.index);let depth=0,quote="",escaped=false;
  for(let i=start;i<source.length;i++){const ch=source[i];if(quote){if(escaped)escaped=false;else if(ch==="\\")escaped=true;else if(ch===quote)quote="";continue;}if(ch==='"'||ch==="'"){quote=ch;continue;}if(ch==="[")depth++;else if(ch==="]"&&--depth===0){try{return JSON.parse(source.slice(start,i+1));}catch{return[];}}}
  return[];
}
async function canonicalRules(env){
  const stored=await readStagedRecord(env,"frontend:TerajuWorks/admin-calculation-rules.html");
  if(!stored)return[];
  return extractRules(stored.text).map((rule,index)=>({rule,index})).filter(x=>Array.isArray(x.rule)&&x.rule[1]&&x.rule[2]&&x.rule[6]);
}
async function normalizeLegacyRates(env,current){
  const entries=await canonicalRules(env);
  if(!entries.length||!current?.rates||!current?.rateItems)return current;
  const byKeyBase=new Map(),byDescription=new Map();
  for(const [key,value] of Object.entries(current.rates)){const base=String(key).replace(/_\d+$/,"");if(!byKeyBase.has(base)&&Number.isFinite(Number(value)))byKeyBase.set(base,{key,value});}
  for(const [key,item] of Object.entries(current.rateItems)){const description=norm(item?.description),unit=norm(item?.unit);if(description&&current.rates[key]!==undefined)byDescription.set(description+"|"+unit,{key,value:current.rates[key]});}
  const rates={...current.rates},rateItems={...current.rateItems};
  for(const {rule,index} of entries){
    const canonicalKey="rule_"+slug(rule[1])+"_"+index;if(Object.prototype.hasOwnProperty.call(rates,canonicalKey))continue;
    const keyBase="rule_"+slug(rule[1]);let match=byKeyBase.get(keyBase);if(!match)match=byDescription.get(norm(rule[2])+"|"+norm(rule[6]));
    if(!match||!Number.isFinite(Number(match.value)))continue;
    rates[canonicalKey]=Math.round(Number(match.value)*100)/100;
    rateItems[canonicalKey]={description:rule[2],unit:rule[6],category:"calculation-rule",groupKey:rule[0]||null,groupTitle:rule[0]||"Calculation Rules"};
  }
  return{...current,rates,rateItems};
}

export async function handleRates(request,env,cors){
  const url=new URL(request.url),state=String(url.searchParams.get("state")||"").trim().toLowerCase();
  if(state&&!STATES[state])return json({message:"Unknown state."},400,cors);
  if(!["GET","PUT"].includes(request.method))return json({message:"Method not allowed."},405,cors);
  const path=state?"data/rates/states/"+state+".json":"data/rates/default.json";
  try{
    const stored=await readStagedRecord(env,path);
    if(!stored)return json({message:"Rate set not found in D1."},404,cors);
    let current=JSON.parse(stored.text);
    current=await normalizeLegacyRates(env,current);
    if(request.method==="GET")return json({rateSet:current,sha:stored.sha,state:state||"default",repo:"cloudflare-d1"},200,cors);
    const supplied=String(request.headers.get("X-Admin-Key")||request.headers.get("X-Admin-Password")||"").trim();
    const expected=String(env.ADMIN_KEY||env.ADMIN_PASSWORD||"").trim();
    if(!expected||!supplied||supplied!==expected)return json({message:"Unauthorized."},401,cors);
    const body=await request.json().catch(()=>({}));
    const incoming=body.rates;
    if(!incoming||typeof incoming!=="object"||Array.isArray(incoming))return json({message:"Invalid rates payload."},400,cors);
    const rates={};
    for(const [key,value] of Object.entries(incoming)){const n=Number(value);if(!Number.isFinite(n)||n<0)return json({message:"Invalid rate for "+key+"."},400,cors);rates[key]=Math.round(n*100)/100;}
    const incomingItems=body.rateItems,rateItems={};
    if(incomingItems!==undefined){
      if(!incomingItems||typeof incomingItems!=="object"||Array.isArray(incomingItems))return json({message:"Invalid rateItems payload."},400,cors);
      for(const [key,item] of Object.entries(incomingItems)){
        if(!key||!item||typeof item!=="object"||Array.isArray(item))return json({message:"Invalid rate item "+key+"."},400,cors);
        const description=String(item.description||"").trim(),unit=String(item.unit||"ls").trim();
        if(!description)return json({message:"Missing description for "+key+"."},400,cors);
        if(rates[key]===undefined)return json({message:"Missing rate for "+key+"."},400,cors);
        rateItems[key]={description,unit:unit||"ls",category:String(item.category||"custom").trim()||"custom",groupKey:item.groupKey?String(item.groupKey):null,groupTitle:item.groupTitle?String(item.groupTitle):"Custom Rate Items"};
      }
    }else if(current.rateItems&&typeof current.rateItems==="object")Object.assign(rateItems,current.rateItems);
    const updated={...current,schemaVersion:current.schemaVersion||"1.0",rateSetId:state||"default",...(state?{state:STATES[state]}:{name:"Default Rate",scope:current.scope||"template"}),currency:current.currency||"MYR",effectiveDate:body.effectiveDate||current.effectiveDate||null,updatedAt:new Date().toISOString(),rates,rateItems};
    const saved=await writeStagedRecord(env,path,JSON.stringify(updated,null,2)+"\n",{recordType:state?"state_rate":"default_rate"});
    return json({ok:true,rateSet:updated,state:state||"default",commit:null,sha:saved.sha},200,cors);
  }catch(error){console.error("D1 rate master error",error instanceof Error?error.message:String(error));return json({message:"Unable to process Rate."},500,cors);}
}
