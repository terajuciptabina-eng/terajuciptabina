const ALLOWED_ORIGINS=new Set(["https://terajuciptabina-eng.github.io","https://terajuworks.hellogomogie.com","https://works.hellogomogie.com"]);
const enc=new TextEncoder();
const hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
const sha=async s=>hex(await crypto.subtle.digest("SHA-256",enc.encode(s)));
const token=(n=32)=>hex(crypto.getRandomValues(new Uint8Array(n)));
const json=(v,status=200,headers={})=>new Response(JSON.stringify(v),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff",...headers}});
const cookie=(name,value,max)=>name+"="+encodeURIComponent(value)+"; HttpOnly; Secure; SameSite=Lax; Domain=hellogomogie.com; Path=/; Max-Age="+max;
const getCookie=(r,n)=>((r.headers.get("Cookie")||"").split(";").map(x=>x.trim()).find(x=>x.startsWith(n+"="))||"").slice(n.length+1);
const cors=(r)=>{const o=r.headers.get("Origin");return ALLOWED_ORIGINS.has(o)?{"Access-Control-Allow-Origin":o,"Access-Control-Allow-Credentials":"true","Vary":"Origin"}:{}};
const pw=async(p,s,i=100000)=>{const k=await crypto.subtle.importKey("raw",enc.encode(p),"PBKDF2",false,["deriveBits"]);return hex(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:enc.encode(s),iterations:i},k,256));};
const roleOK=x=>x==="homeowner"||x==="contractor";
async function current(r,e){const t=decodeURIComponent(getCookie(r,"tw_session")||"");if(!t)return null;return e.DB.prepare("SELECT a.id,a.legacy_account_id,a.role,a.full_name,a.email,a.email_verified_at FROM tw_sessions s JOIN tw_accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.expires_at>CURRENT_TIMESTAMP").bind(await sha(t)).first();}
async function session(e,a){const t=token();await e.DB.prepare("INSERT INTO tw_sessions(id,account_id,token_hash,expires_at) VALUES(?,?,?,datetime('now','+30 days'))").bind(crypto.randomUUID(),a.id,await sha(t)).run();return t;}
async function send(e,to,subject,content){
 if(!e.RESEND_API_KEY||!e.EMAIL_FROM)throw Error("Email delivery is not configured");
 const safeContent=String(content||"");
 const html='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head><body style="margin:0;padding:0;background:#f3f5f8;font-family:Arial,Helvetica,sans-serif;color:#172033"><div style="display:none;max-height:0;overflow:hidden;opacity:0">Important information about your TERAJUWORKS account.</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f3f5f8;padding:32px 12px"><tr><td align="center"><table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #e6eaf0;border-radius:14px;overflow:hidden"><tr><td style="padding:26px 36px;background:#111827"><div style="font-size:21px;line-height:28px;font-weight:700;letter-spacing:1.5px;color:#ffffff">TERAJUWORKS</div><div style="margin-top:4px;font-size:11px;letter-spacing:2px;color:#aeb8c8">BUILD WITH CONFIDENCE</div></td></tr><tr><td style="padding:36px;font-size:15px;line-height:1.75;color:#344054">'+safeContent+'</td></tr><tr><td style="padding:22px 36px;background:#f8fafc;border-top:1px solid #e6eaf0;font-size:12px;line-height:1.7;color:#667085">This is an automated account service message from TERAJUWORKS.<br>For assistance, contact <a href="mailto:terajuworks@hellogomogie.com" style="color:#344054;text-decoration:underline">terajuworks@hellogomogie.com</a>.<br><span style="color:#98a2b3">Please do not reply with your password or verification codes.</span></td></tr></table><div style="padding:18px 8px;font-size:11px;color:#98a2b3;text-align:center">© '+new Date().getUTCFullYear()+' TERAJUWORKS. All rights reserved.</div></td></tr></table><style>a{color:#174ea6}a[href*="token="]{display:inline-block;background:#172033;color:#ffffff!important;text-decoration:none!important;padding:12px 22px;border-radius:7px;font-weight:700;margin:10px 0}p{margin:0 0 16px}</style></body></html>';
 const plain=safeContent.replace(/<[^>]*>/g," ").replace(/&nbsp;/g," ").replace(/&amp;/g,"&").replace(/\\s+/g," ").trim();
 const r=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+e.RESEND_API_KEY,"Content-Type":"application/json"},body:JSON.stringify({from:e.EMAIL_FROM,to:[to],subject,html,text:plain+"\\n\\nTERAJUWORKS\\nSupport: terajuworks@hellogomogie.com"})});
 if(!r.ok)throw Error("Email provider rejected request");
}
async function issue(e,a,purpose,ttl=24){await e.DB.prepare("DELETE FROM tw_auth_tokens WHERE account_id=? AND purpose=?").bind(a.id,purpose).run();const t=token();await e.DB.prepare("INSERT INTO tw_auth_tokens(id,account_id,purpose,token_hash,expires_at) VALUES(?,?,?,?,datetime('now',?))").bind(crypto.randomUUID(),a.id,purpose,await sha(t),"+"+ttl+" hours").run();return t;}
async function rate(e,r,key){const ip=r.headers.get("CF-Connecting-IP")||"unknown",h=await sha(key+"|"+ip);const row=await e.DB.prepare("SELECT COUNT(*) n FROM tw_rate_limits WHERE key_hash=? AND created_at>datetime('now','-1 hour')").bind(h).first();if((row?.n||0)>=10)return false;await e.DB.prepare("INSERT INTO tw_rate_limits(id,key_hash) VALUES(?,?)").bind(crypto.randomUUID(),h).run();return true;}
async function oauthStart(r,e,provider,role){const client=provider==="google"?e.GOOGLE_CLIENT_ID:e.FACEBOOK_APP_ID;if(!client)return json({error:"Provider not configured"},503);const state=token(24),nonce=token(24),verifier=token(48),challenge=btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(verifier))))).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");await e.DB.prepare("INSERT INTO tw_oauth_states(state_hash,provider,nonce,code_verifier,role,expires_at) VALUES(?,?,?,?,?,datetime('now','+10 minutes'))").bind(await sha(state),provider,nonce,verifier,role).run();const redirect=e.PUBLIC_BASE_URL+"/auth/oauth/"+provider+"/callback";const params=provider==="google"?{client_id:client,redirect_uri:redirect,response_type:"code",scope:"openid email profile",state,nonce,code_challenge:challenge,code_challenge_method:"S256"}:{client_id:client,redirect_uri:redirect,response_type:"code",scope:"email,public_profile",state};const url=provider==="google"?"https://accounts.google.com/o/oauth2/v2/auth?":"https://www.facebook.com/v26.0/dialog/oauth?";return new Response(null,{status:302,headers:{Location:url+new URLSearchParams(params), "Set-Cookie":cookie("tw_oauth",state,600),"Cache-Control":"no-store"}});}
async function oauthCallback(r,e,provider){let stage="parse_callback";try{const u=new URL(r.url),state=u.searchParams.get("state")||"",code=u.searchParams.get("code")||"",c=decodeURIComponent(getCookie(r,"tw_oauth")||"");if(!state||state!==c)return json({error:"Invalid OAuth state"},400);stage="read_state";const oauthDb=typeof e.DB.withSession==="function"?e.DB.withSession("first-primary"):e.DB;const s=await oauthDb.prepare("SELECT * FROM tw_oauth_states WHERE state_hash=? AND provider=? AND expires_at>CURRENT_TIMESTAMP").bind(await sha(state),provider).first();if(!s)return json({error:"Expired OAuth state"},400);stage="consume_state";await e.DB.prepare("DELETE FROM tw_oauth_states WHERE state_hash=?").bind(await sha(state)).run();const redirect=e.PUBLIC_BASE_URL+"/auth/oauth/"+provider+"/callback";let profile;if(provider==="google"){stage="google_token_exchange";const t=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code,client_id:e.GOOGLE_CLIENT_ID,client_secret:e.GOOGLE_CLIENT_SECRET,redirect_uri:redirect,grant_type:"authorization_code",code_verifier:s.code_verifier})});const d=await t.json();if(!t.ok)return json({error:"Google authorization failed"},400);const v=await fetch("https://oauth2.googleapis.com/tokeninfo?id_token="+encodeURIComponent(d.id_token));const p=await v.json();if(!v.ok||p.aud!==e.GOOGLE_CLIENT_ID||p.iss!=="https://accounts.google.com"||p.nonce!==s.nonce||Number(p.exp)<=Math.floor(Date.now()/1000)||!p.sub||p.email_verified!=="true")return json({error:"Google identity could not be verified"},400);profile={id:p.sub,email:p.email,name:p.name||p.email};}else{stage="facebook_token_fetch";let t;try{t=await fetch("https://graph.facebook.com/v26.0/oauth/access_token?"+new URLSearchParams({client_id:e.FACEBOOK_APP_ID,client_secret:e.FACEBOOK_APP_SECRET,redirect_uri:redirect,code}));}catch(err){console.error("Facebook token endpoint fetch failed",JSON.stringify({message:err instanceof Error?err.message:String(err)}));return json({error:"Facebook token service is temporarily unreachable",stage:"facebook_token_fetch"},502);}stage="facebook_token_body_read";const raw=await t.text();let d;try{stage="facebook_token_json_parse";d=JSON.parse(raw);}catch{console.error("Facebook token endpoint returned non-JSON",JSON.stringify({status:t.status,contentType:t.headers.get("content-type"),bodyPreview:raw.slice(0,300)}));return json({error:"Facebook token service returned an unreadable response",stage:"facebook_token_response",http_status:t.status},502);}if(!t.ok){const fb=d?.error||{};console.error("Facebook token exchange rejected",JSON.stringify({status:t.status,code:fb.code||null,subcode:fb.error_subcode||null,type:fb.type||null,message:fb.message||null}));return json({error:"Facebook authorization failed",stage:"facebook_token_rejected",http_status:t.status,provider_code:fb.code||null,provider_subcode:fb.error_subcode||null,provider_message:fb.message||"Unknown Facebook error"},400);}if(typeof d?.access_token!=="string"||!d.access_token||!e.FACEBOOK_APP_ID||!e.FACEBOOK_APP_SECRET){console.error("Facebook token response missing required fields",JSON.stringify({hasAccessToken:typeof d?.access_token==="string"&&!!d.access_token,hasAppId:!!e.FACEBOOK_APP_ID,hasAppSecret:!!e.FACEBOOK_APP_SECRET,responseKeys:Object.keys(d||{})}));return json({error:"Facebook OAuth configuration or token response is incomplete",stage:"facebook_token_payload_invalid"},502);}stage="facebook_appsecret_proof";const appProof=await (async()=>{const key=await crypto.subtle.importKey("raw",enc.encode(e.FACEBOOK_APP_SECRET),{name:"HMAC",hash:"SHA-256"},false,["sign"]);return hex(await crypto.subtle.sign("HMAC",key,enc.encode(d.access_token)));})();stage="facebook_debug_token_fetch";const debugResponse=await fetch("https://graph.facebook.com/v26.0/debug_token?"+new URLSearchParams({input_token:d.access_token,access_token:e.FACEBOOK_APP_ID+"|"+e.FACEBOOK_APP_SECRET}));stage="facebook_debug_token_parse";const debug=await debugResponse.json();if(!debugResponse.ok){console.error("Facebook debug-token rejected",JSON.stringify({status:debugResponse.status,providerError:debug?.error?.message||null,providerCode:debug?.error?.code||null}));return json({error:"Facebook token validation failed",stage:"facebook_debug_token_rejected",http_status:debugResponse.status,provider_message:debug?.error?.message||"Unknown Facebook error"},502);}if(!debug.data?.is_valid||debug.data.app_id!==e.FACEBOOK_APP_ID||!debug.data.user_id)return json({error:"Facebook identity could not be verified"},400);stage="facebook_profile_fetch";const profileResponse=await fetch("https://graph.facebook.com/v26.0/me?fields=id,name,email&access_token="+encodeURIComponent(d.access_token)+"&appsecret_proof="+appProof);stage="facebook_profile_parse";const p=await profileResponse.json();if(!profileResponse.ok){console.error("Facebook profile request rejected",JSON.stringify({status:profileResponse.status,providerError:p?.error?.message||null,providerCode:p?.error?.code||null}));return json({error:"Facebook profile retrieval failed",stage:"facebook_profile_rejected",http_status:profileResponse.status,provider_message:p?.error?.message||"Unknown Facebook error"},502);}if(!p.id||!p.email||p.id!==debug.data.user_id)return json({error:"Facebook did not return a verified email"},400);profile={id:p.id,email:p.email,name:p.name||p.email};}
stage="resolve_linked_account";let a=await e.DB.prepare("SELECT a.* FROM tw_oauth_identities i JOIN tw_accounts a ON a.id=i.account_id WHERE i.provider=? AND i.provider_user_id=?").bind(provider,profile.id).first();
if(a){
 // The workspace selected on the sign-in page is authoritative. Never redirect
 // into another workspace just because an older OAuth link points there.
 if(String(a.email||"").toLowerCase()!==String(profile.email||"").toLowerCase())return json({error:"The social account email no longer matches its linked TERAJUWORKS account. Sign in with the registered email or contact support."},403);
 if(a.role!==s.role){
  stage="resolve_selected_workspace_account";
  const selected=await e.DB.prepare("SELECT * FROM tw_accounts WHERE role=? AND (email=? COLLATE NOCASE OR lower(json_extract(profile_json, '$.email'))=lower(?)) ORDER BY CASE WHEN email=? COLLATE NOCASE THEN 0 ELSE 1 END LIMIT 3").bind(s.role,profile.email,profile.email,profile.email).all();
  const selectedAccounts=selected.results||[];
  if(selectedAccounts.length!==1)return json({error:selectedAccounts.length?"More than one account matches this email in the selected workspace. Contact support to verify the correct account.":"This social identity is linked to a different workspace and no matching account exists in the workspace you selected. No workspace switch was made."},409);
  a=selectedAccounts[0];
  await e.DB.prepare("UPDATE tw_oauth_identities SET account_id=? WHERE provider=? AND provider_user_id=?").bind(a.id,provider,profile.id).run();
 }
}else{
 stage="match_existing_email";
 // Imported records with conflicting emails preserve the original profile email.
 // Resolve that identity before creating another account; never change its role.
 const matches=await e.DB.prepare("SELECT * FROM tw_accounts WHERE email=? COLLATE NOCASE OR lower(json_extract(profile_json, '$.email'))=lower(?) ORDER BY CASE WHEN email=? COLLATE NOCASE THEN 0 ELSE 1 END LIMIT 3").bind(profile.email,profile.email,profile.email).all();
 const candidates=matches.results||[];
 if(candidates.length>1)return json({error:"More than one existing TERAJUWORKS account matches this social email. Contact support to verify the correct account before linking."},409);
 if(!candidates.length){
  stage="create_oauth_account";const accountId=(s.role==="homeowner"?"HME":"CTR")+"-"+new Date().toISOString().slice(0,10).replace(/-/g,"")+"-"+token(3).slice(0,6).toUpperCase();
  await e.DB.prepare("INSERT OR IGNORE INTO tw_accounts(id,role,full_name,email,country,email_verified_at) VALUES(?,?,?,?,?,CURRENT_TIMESTAMP)").bind(accountId,s.role,profile.name||profile.email,profile.email,"MY").run();
  a=await e.DB.prepare("SELECT * FROM tw_accounts WHERE email=? COLLATE NOCASE").bind(profile.email).first();
  if(!a)return json({error:"Unable to create account from social identity"},500);
 }else{
  a=candidates[0];
  if(a.role!==s.role)return json({error:"This email is registered in the "+a.role+" workspace. The requested "+s.role+" workspace does not match the existing account. Contact admin to correct the account role; no workspace switch was made."},409);
  if(a.email!==profile.email){
   const occupied=await e.DB.prepare("SELECT id FROM tw_accounts WHERE email=? COLLATE NOCASE AND id<>?").bind(profile.email,a.id).first();
   if(occupied)return json({error:"This social email is already linked to another TERAJUWORKS account."},409);
   await e.DB.prepare("UPDATE tw_accounts SET email=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(profile.email,a.id).run();
   a.email=profile.email;
  }
 }
}
if(!a.email_verified_at){stage="verify_email";
 if(provider==="google"){
  await e.DB.prepare("UPDATE tw_accounts SET email_verified_at=CURRENT_TIMESTAMP WHERE id=?").bind(a.id).run();
  a.email_verified_at=new Date().toISOString();
 }else{
  const verify=await issue(e,a,"verify_email",24),link=e.APP_BASE_URL+"/verify-email.html?token="+verify;
  try{await send(e,a.email,"Verify your TERAJUWORKS account",'<p>Hello '+a.full_name.replace(/[&<>"]/g,"")+'</p><p><a href="'+link+'">Verify your email address</a></p>');}
  catch(err){return json({error:"Email verification delivery is unavailable"},503);}
  return new Response(null,{status:302,headers:{Location:e.APP_BASE_URL+"/verify-email.html?sent=1","Set-Cookie":cookie("tw_oauth","",0),"Cache-Control":"no-store"}});
 }
}
stage="link_identity";await e.DB.prepare("INSERT OR IGNORE INTO tw_oauth_identities(provider,provider_user_id,account_id) VALUES(?,?,?)").bind(provider,profile.id,a.id).run();
stage="create_session";const st=await session(e,a);const redirectHeaders=new Headers({Location:e.APP_BASE_URL+"/"+(a.role==="homeowner"?"homeowner.html":"contractor.html")+"?auth=success","Cache-Control":"no-store"});redirectHeaders.append("Set-Cookie",cookie("tw_session",st,2592000));redirectHeaders.append("Set-Cookie",cookie("tw_oauth","",0));return new Response(null,{status:302,headers:redirectHeaders});}catch(err){const e2=err instanceof Error?err:new Error(String(err));e2.message="stage="+stage+"; "+e2.message;throw e2;}}

const safeEq=(a,b)=>{if(!a||!b||a.length!==b.length)return false;let v=0;for(let i=0;i<a.length;i++)v|=a.charCodeAt(i)^b.charCodeAt(i);return v===0;};
async function adminOK(r,e){const got=(r.headers.get("Authorization")||"").replace(/^Bearer /i,""),bridge=r.headers.get("X-Teraju-Admin-Bridge")||"";return (!!e.MIGRATION_SECRET&&safeEq(got,e.MIGRATION_SECRET))|| (!!e.AUTH_PROXY_SECRET&&safeEq(bridge,e.AUTH_PROXY_SECRET));}
async function legacyRecords(e){
 const repo=e.LEGACY_REPO||"terajuciptabina-eng/terajuciptabina",ref=e.LEGACY_REF||"main";
 const headers={"Accept":"application/vnd.github+json","User-Agent":"TerajuWorks-Legacy-Migration","X-GitHub-Api-Version":"2022-11-28"};
 if(e.LEGACY_GITHUB_TOKEN)headers.Authorization="Bearer "+e.LEGACY_GITHUB_TOKEN;
 const tr=await fetch("https://api.github.com/repos/"+repo+"/git/trees/"+encodeURIComponent(ref)+"?recursive=1",{headers});
 if(!tr.ok){const requestId=tr.headers.get("x-github-request-id")||"unavailable";throw Error("GitHub tree request failed: HTTP "+tr.status+"; request-id "+requestId);}
 const tree=await tr.json();if(tree.truncated)throw Error("GitHub source tree response was truncated");
 const files=(tree.tree||[]).filter(x=>x.type==="blob"&&/^data\/users\/(homeowners|contractors)\/[^/]+\.json$/.test(x.path));
 if(!files.length)throw Error("No legacy account JSON files found at "+repo+"@"+ref);
 const out=[];
 for(let i=0;i<files.length;i+=8){
  const batch=await Promise.all(files.slice(i,i+8).map(async f=>{
   const res=await fetch("https://raw.githubusercontent.com/"+repo+"/"+ref+"/"+f.path);
   if(!res.ok)throw Error("Legacy source file request failed: HTTP "+res.status+" for "+f.path);
   try{return {path:f.path,record:await res.json()};}catch{throw Error("Legacy source file contains invalid JSON: "+f.path);}
  }));out.push(...batch);
 }
 return out;
}
function legacyIdentity(item){
 const r=item.record||{},role=item.path.includes("/homeowners/")?"homeowner":"contractor";
 const id=String(role==="homeowner"?r.homeownerId||"":r.contractorId||"").trim();
 const p=r.profile&&typeof r.profile==="object"?r.profile:{};
 const email=String(p.email||r.email||"").trim().toLowerCase();
 const valid=/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
 return {id,role,email,valid,name:String(p.name||r.name||"Legacy user").trim().slice(0,160)||"Legacy user",phone:String(p.phone||"").slice(0,80),country:String(r.country||"MY").slice(0,8),profile:p,record:r};
}
async function legacyPreview(e){
 const rows=await legacyRecords(e),items=rows.filter(x=>!x.error).map(legacyIdentity);
 const counts=new Map();for(const x of items)if(x.valid)counts.set(x.email,(counts.get(x.email)||0)+1);
 const dup=new Set([...counts].filter(([,n])=>n>1).map(([email])=>email));
 return {total:rows.length,parsed:items.length,invalidJson:rows.length-items.length,homeowners:items.filter(x=>x.role==="homeowner").length,contractors:items.filter(x=>x.role==="contractor").length,missingOrInvalidEmail:items.filter(x=>!x.valid).length,duplicateEmailRecords:items.filter(x=>x.valid&&dup.has(x.email)).length,eligible:items.filter(x=>x.id&&x.valid&&!dup.has(x.email)).length,items,duplicateEmails:dup};
}
async function legacyImport(e,onStage=()=>{}){
 onStage("load_legacy_source");
 const p=await legacyPreview(e),results={imported:0,needsReview:0,skipped:0};
 for(const x of p.items){
  if(!x.id){results.skipped++;continue;}
  let status=x.valid&&!p.duplicateEmails.has(x.email)?"ready":"needs_review";
  let email=x.email;
  if(status==="ready"){
   onStage("check_existing_email");
   const occupied=await e.DB.prepare("SELECT id FROM tw_accounts WHERE email=? COLLATE NOCASE AND (legacy_account_id IS NULL OR legacy_account_id<>?)").bind(email,x.id).first();
   if(occupied)status="needs_review";
  }
  if(status==="needs_review")email="legacy-"+(await sha(x.id)).slice(0,24)+"@invalid.terajuworks.local";
  try{
   onStage("check_existing_legacy_account");
   const existingLegacy=await e.DB.prepare("SELECT password_hash FROM tw_accounts WHERE legacy_account_id=?").bind(x.id).first();
   if(existingLegacy?.password_hash){results.skipped++;continue;}
   const fullRecord=JSON.stringify(x.record),chars=Array.from(fullRecord),chunkSize=120000,chunks=[];
   for(let offset=0;offset<chars.length;offset+=chunkSize)chunks.push(chars.slice(offset,offset+chunkSize).join(""));
   const statements=[
    e.DB.prepare("INSERT INTO tw_accounts(id,legacy_account_id,role,full_name,email,phone,country,profile_json,legacy_record_json,legacy_status,password_hash,password_salt,email_verified_at) VALUES(?,?,?,?,?,?,?,?,NULL,?,NULL,NULL,NULL) ON CONFLICT(legacy_account_id) DO UPDATE SET role=excluded.role,full_name=excluded.full_name,phone=excluded.phone,country=excluded.country,profile_json=excluded.profile_json,legacy_status=excluded.legacy_status,email=CASE WHEN tw_accounts.password_hash IS NULL THEN excluded.email ELSE tw_accounts.email END WHERE tw_accounts.password_hash IS NULL").bind(x.id,x.id,x.role,x.name,email,x.phone,x.country,JSON.stringify(x.profile),status),
    e.DB.prepare("DELETE FROM tw_legacy_record_chunks WHERE account_id=?").bind(x.id)
   ];
   chunks.forEach((payload,index)=>statements.push(e.DB.prepare("INSERT INTO tw_legacy_record_chunks(account_id,chunk_index,chunk_count,payload) VALUES(?,?,?,?)").bind(x.id,index,chunks.length,payload)));
   onStage("write_account_and_chunks");
   await e.DB.batch(statements);
   if(status==="ready")results.imported++;else results.needsReview++;
  }catch(err){console.error("Legacy import record failed",String(err));results.skipped++;}
 }
 return {...results,sourceRecords:p.total};
}


async function provisionLegacyAccount(e,a){
 if(a.legacy_account_id)return a.legacy_account_id;
 if(!e.AUTH_PROXY_SECRET||!e.DATA_API_BASE)throw Error("Account data bridge is not configured");
 const response=await fetch(new URL("/api/auth",e.DATA_API_BASE),{method:"POST",headers:{"Content-Type":"application/json","X-Teraju-Auth-Proxy-Secret":e.AUTH_PROXY_SECRET},body:JSON.stringify({action:"provision",id:a.id,role:a.role,name:a.full_name,email:a.email,country:"MY"})});
 const data=await response.json().catch(()=>({}));
 if(!response.ok||!data.success||data.id!==a.id)throw Error(data.message||"Unable to link account data record");
 await e.DB.prepare("UPDATE tw_accounts SET legacy_account_id=? WHERE id=? AND legacy_account_id IS NULL").bind(a.id,a.id).run();
 a.legacy_account_id=a.id;
 return a.id;
}


async function sendWelcomeWhatsApp(e,{role,id,name,phone,country}){
 const token=String(e.WHATSAPP_ACCESS_TOKEN||"").trim(),phoneNumberId=String(e.WHATSAPP_PHONE_NUMBER_ID||"").trim(),configured=String(e.WHATSAPP_SIGNUP_TEMPLATE_NAME||"").trim();
 const templateName=configured==="teraju_works_signup"?"teraju_works_account_confirmation":configured;
 const language=String(e.WHATSAPP_SIGNUP_TEMPLATE_LANGUAGE||"en").trim();
 if(!token||!phoneNumberId||!templateName)return{sent:false,reason:"WhatsApp service is not configured."};
 const dialCodes={MY:"60",SG:"65",ID:"62",TH:"66",PH:"63",VN:"84",BN:"673"},dial=dialCodes[String(country||"").toUpperCase()];
 if(!dial)return{sent:false,reason:"Registered country is not verified."};
 const raw=String(phone||"").trim(),digits=raw.replace(/\D/g,""),normalized=raw.startsWith("+")?"+"+digits:digits.startsWith(dial)?"+"+digits:"+"+dial+digits.replace(/^0+/,""),recipient=normalized.replace(/^\+/,"");
 if(!/^\d{8,15}$/.test(recipient))return{sent:false,reason:"Invalid WhatsApp recipient number."};
 try{
  const response=await fetch("https://graph.facebook.com/v23.0/"+phoneNumberId+"/messages",{method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify({messaging_product:"whatsapp",to:recipient,type:"template",template:{name:templateName,language:{code:language},components:[{type:"body",parameters:[{type:"text",parameter_name:"customer_name",text:String(name)},{type:"text",parameter_name:"account_id",text:String(id)}]}]}})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok){console.error("Welcome WhatsApp failed",JSON.stringify({status:response.status,recipientLast4:recipient.slice(-4)}));return{sent:false,reason:"Welcome WhatsApp message could not be sent."};}
  return{sent:true,messageId:data?.messages?.[0]?.id||null};
 }catch(error){console.error("Welcome WhatsApp request failed",error instanceof Error?error.message:String(error));return{sent:false,reason:"Welcome WhatsApp message could not be sent."};}
}

async function saveLegacyAccountRecord(e,a,record){
 const text=JSON.stringify(record,null,2)+"\n",chars=Array.from(text),chunks=[];
 for(let i=0;i<chars.length;i+=120000)chunks.push(chars.slice(i,i+120000).join(""));
 if(!chunks.length)chunks.push("");
 await e.DB.batch([
  e.DB.prepare("DELETE FROM tw_legacy_record_chunks WHERE account_id=?").bind(a.id),
  ...chunks.map((payload,index)=>e.DB.prepare("INSERT INTO tw_legacy_record_chunks(account_id,chunk_index,chunk_count,payload) VALUES(?,?,?,?)").bind(a.id,index,chunks.length,payload)),
  e.DB.prepare("UPDATE tw_accounts SET profile_json=?,country=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(JSON.stringify(record.profile||{}),String(record.country||"MY"),a.id)
 ]);
}

function legacyAccountRecord(a){
 const id=String(a.legacy_account_id||a.id).trim().toUpperCase(),role=a.role;
 return{
  schemaVersion:1,recordType:"user-account",storage:"cloudflare-d1",role,
  country:String(a.country||"MY").trim().toUpperCase(),
  [role==="homeowner"?"homeownerId":"contractorId"]:id,
  profile:{name:String(a.full_name||"").trim(),email:String(a.email||"").trim().toLowerCase(),phone:String(a.phone||"").trim()},
  auth:{mode:"legacy-account-id",passwordStored:false},state:"active",
  plannerRecords:{build:[],renovation:[]},
  createdAt:a.created_at||new Date().toISOString(),updatedAt:new Date().toISOString()
 };
}

async function proxyLegacyApi(r,e,u,h){
 if(!e.AUTH_PROXY_SECRET||!e.DATA_API_BASE)return json({error:"Authenticated data API proxy is not configured"},503,h);
 const route=u.pathname.slice(5);
 if(!["auth","quotations","project-control","subscription"].includes(route))return json({error:"API route not available through this gateway"},404,h);
 let source={};
 if(r.method==="GET")source=Object.fromEntries(u.searchParams.entries());
 else{try{source=await r.clone().json();if(r.method==="DELETE")source={...Object.fromEntries(u.searchParams.entries()),...source};}catch{return json({error:"Invalid JSON request"},400,h);}}
 let account=null;
 if(route==="auth"&&r.method==="POST"&&!await rate(e,r,"legacy-signup"))return json({error:"Try again later"},429,h);
 if(!(route==="auth"&&r.method==="POST")){
  account=await current(r,e);
  if(!account)return json({error:"Authentication required"},401,h);
  if(!account.legacy_account_id){
   try{await provisionLegacyAccount(e,account);}
   catch(err){console.error("Legacy account provisioning failed",String(err));return json({error:"Account data is being prepared. Please try again shortly."},503,h);}
  }
  const accountId=String(account.legacy_account_id||account.id).toUpperCase();
  const requestedId=String(source.id||"").trim().toUpperCase();
  const requestedRole=String(source.role||"").toLowerCase();
  if(route!=="subscription"){
   if(!requestedId||requestedId!==accountId)return json({error:"Account ownership check failed"},403,h);
   if(route!=="project-control"&&requestedRole!==account.role)return json({error:"Workspace role check failed"},403,h);
   if(route==="project-control"&&account.role!=="contractor")return json({error:"Contractor workspace required"},403,h);
  }
 }
 const target=new URL(u.pathname+u.search,e.DATA_API_BASE);
 const headers=new Headers({"Accept":"application/json","X-Teraju-Auth-Proxy-Secret":e.AUTH_PROXY_SECRET});
 if(account){headers.set("X-Teraju-Account-Id",String(account.legacy_account_id||account.id));headers.set("X-Teraju-Account-Role",account.role);}
 if(r.method!=="GET"&&r.method!=="HEAD")headers.set("Content-Type",r.headers.get("Content-Type")||"application/json");
 const response=await fetch(target.toString(),{method:r.method,headers,body:["GET","HEAD"].includes(r.method)?undefined:await r.text()});
 const outHeaders={"Cache-Control":"no-store","Content-Type":response.headers.get("Content-Type")||"application/json"};
 return new Response(await response.arrayBuffer(),{status:response.status,headers:{...h,...outHeaders}});
}

export default {async fetch(r,e){const u=new URL(r.url),h=cors(r);if(r.method==="OPTIONS")return new Response(null,{headers:{...h,"Access-Control-Allow-Methods":"GET,POST,PATCH,PUT,DELETE,OPTIONS","Access-Control-Allow-Headers":"Content-Type"}});if(u.pathname.startsWith("/auth/oauth/")){const p=u.pathname.split("/")[3],cb=u.pathname.endsWith("/callback");if(!["google","facebook"].includes(p))return json({error:"Unknown provider"},404,h);if(!cb){const role=u.searchParams.get("role");if(!roleOK(role))return json({error:"Workspace required"},400,h);return oauthStart(r,e,p,role);}try{return await oauthCallback(r,e,p);}catch(err){const traceId=crypto.randomUUID();console.error("OAuth callback exception",JSON.stringify({traceId,provider:p,rayId:r.headers.get("cf-ray")||null,message:err instanceof Error?err.message:String(err),stack:err instanceof Error?err.stack:undefined}));return json({error:"OAuth callback failed",traceId,stage:err&&typeof err.oauthStage==="string"?err.oauthStage:(String(err instanceof Error?err.message:err).match(/stage=([a-z_]+)/)||[])[1]||"unknown"},500,h);}}

if(u.pathname==="/admin/accounts/delete"&&r.method==="DELETE"){
 if(!await adminOK(r,e))return json({ok:false,error:"Unauthorized"},401,h);
 const b=await r.json().catch(()=>({})),id=String(b.id||"").trim().toUpperCase(),role=String(b.role||"").toLowerCase();
 if(!/^(HME|CTR)-[A-Z0-9-]{6,40}$/.test(id)||!roleOK(role)||!id.startsWith(role==="homeowner"?"HME-":"CTR-"))return json({ok:false,error:"Valid account ID and matching role are required"},400,h);
 if(!e.AUTH_PROXY_SECRET||!e.API||typeof e.API.fetch!=="function")return json({ok:false,error:"Permanent account API service binding is not configured; no records were removed"},503,h);
 const account=await e.DB.prepare("SELECT id,legacy_account_id,role FROM tw_accounts WHERE (id=? OR legacy_account_id=?) AND role=? LIMIT 1").bind(id,id,role).first();
 if(!account)return json({ok:false,error:"Account does not exist in the production D1 database. No deletion was reported."},404,h);
 const legacyId=String(account.legacy_account_id||account.id).trim().toUpperCase();
 const upstream=await e.API.fetch("https://api.hellogomogie.com/api/auth",{
  method:"POST",
  headers:{"Accept":"application/json","Content-Type":"application/json","X-Teraju-Auth-Proxy-Secret":e.AUTH_PROXY_SECRET},
  body:JSON.stringify({action:"delete",id:legacyId,role})
 });
 const upstreamText=await upstream.text();
 let upstreamBody={};
 try{upstreamBody=JSON.parse(upstreamText)}catch{}
 if(!upstream.ok||upstreamBody.success!==true||String(upstreamBody.id||"").trim().toUpperCase()!==legacyId||String(upstreamBody.role||"").toLowerCase()!==role){
  const detail=String(upstreamBody.message||upstreamBody.error||upstreamText||"No response body").replace(/[\\r\\n\\t]+/g," ").slice(0,360);
  console.error("Permanent account upstream deletion rejected",{status:upstream.status,contentType:upstream.headers.get("content-type")||"",detail});
  return json({ok:false,error:"Permanent account deletion upstream failed; Cloudflare account was retained.",upstreamStatus:upstream.status,upstreamContentType:upstream.headers.get("content-type")||"unknown",upstreamDetail:detail},502,h);
 }
 if(account){
  await e.DB.batch([
   e.DB.prepare("DELETE FROM tw_sessions WHERE account_id=?").bind(account.id),
   e.DB.prepare("DELETE FROM tw_auth_tokens WHERE account_id=?").bind(account.id),
   e.DB.prepare("DELETE FROM tw_oauth_identities WHERE account_id=?").bind(account.id),
   e.DB.prepare("DELETE FROM tw_legacy_record_chunks WHERE account_id=?").bind(account.id),
   e.DB.prepare("DELETE FROM tw_accounts WHERE id=?").bind(account.id)
  ]);
 }
 const remains=await e.DB.prepare("SELECT id FROM tw_accounts WHERE (id=? OR legacy_account_id=?) AND role=? LIMIT 1").bind(id,id,role).first();
 const [sessions,tokens,identities,chunks]=await Promise.all([
  e.DB.prepare("SELECT COUNT(*) AS n FROM tw_sessions WHERE account_id=?").bind(account.id).first(),
  e.DB.prepare("SELECT COUNT(*) AS n FROM tw_auth_tokens WHERE account_id=?").bind(account.id).first(),
  e.DB.prepare("SELECT COUNT(*) AS n FROM tw_oauth_identities WHERE account_id=?").bind(account.id).first(),
  e.DB.prepare("SELECT COUNT(*) AS n FROM tw_legacy_record_chunks WHERE account_id=?").bind(account.id).first()
 ]);
 if(remains||Number(sessions?.n)||Number(tokens?.n)||Number(identities?.n)||Number(chunks?.n))return json({ok:false,error:"Permanent deletion could not be verified; linked D1 records remain."},500,h);
 return json({ok:true,id,role,d1Deleted:true,githubDeleted:upstreamBody.githubDeleted===true,githubAlreadyAbsent:upstreamBody.alreadyAbsent===true,permanent:true,verified:true},200,h);
}
if(u.pathname==="/admin/legacy/status"&&r.method==="GET"){if(!await adminOK(r,e))return json({error:"Unauthorized"},401,h);try{const counts=await e.DB.prepare("SELECT COUNT(*) total,SUM(CASE WHEN legacy_status='ready' AND activation_sent_at IS NULL THEN 1 ELSE 0 END) ready,SUM(CASE WHEN legacy_status='needs_review' THEN 1 ELSE 0 END) needs_review,SUM(CASE WHEN legacy_status='notified' OR activation_sent_at IS NOT NULL THEN 1 ELSE 0 END) notified,SUM(CASE WHEN legacy_status='active' THEN 1 ELSE 0 END) active,SUM(CASE WHEN password_hash IS NOT NULL AND password_hash<>'' THEN 1 ELSE 0 END) with_password FROM tw_accounts WHERE legacy_account_id IS NOT NULL").first();const setting=await e.DB.prepare("SELECT value FROM tw_legacy_migration_settings WHERE key='notifications_paused'").first();return json({ok:true,counts:{total:counts?.total||0,ready:counts?.ready||0,needs_review:counts?.needs_review||0,notified:counts?.notified||0,active:counts?.active||0,with_password:counts?.with_password||0},notificationsPaused:setting?.value==="true",generatedAt:new Date().toISOString()},200,h);}catch(err){console.error("Legacy admin status failed",err);return json({error:"Unable to read migration status. Apply the latest D1 migration first."},503,h);}}
if(u.pathname==="/admin/legacy/settings"&&r.method==="POST"){if(!await adminOK(r,e))return json({error:"Unauthorized"},401,h);const b=await r.json().catch(()=>({}));if(typeof b.notificationsPaused!=="boolean")return json({error:"notificationsPaused must be boolean"},400,h);await e.DB.prepare("INSERT INTO tw_legacy_migration_settings(key,value,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=CURRENT_TIMESTAMP").bind("notifications_paused",String(b.notificationsPaused)).run();return json({ok:true,notificationsPaused:b.notificationsPaused},200,h);}
if(u.pathname==="/admin/legacy/preview"&&r.method==="POST"){if(!await adminOK(r,e))return json({error:"Unauthorized"},401,h);try{const p=await legacyPreview(e);return json({total:p.total,parsed:p.parsed,invalidJson:p.invalidJson,homeowners:p.homeowners,contractors:p.contractors,missingOrInvalidEmail:p.missingOrInvalidEmail,duplicateEmailRecords:p.duplicateEmailRecords,eligible:p.eligible},200,h);}catch(err){const traceId=crypto.randomUUID();console.error("Legacy preview failed",traceId,err instanceof Error?err.message:String(err));return json({error:"Legacy preview failed",traceId},502,h);}}
if(u.pathname==="/admin/legacy/import"&&r.method==="POST"){if(!await adminOK(r,e))return json({error:"Unauthorized"},401,h);const b=await r.json().catch(()=>({}));if(b.confirm!==true)return json({error:"Explicit confirm:true required"},400,h);const traceId=crypto.randomUUID();let stage="initialise";console.log("Legacy import started",traceId);try{const result=await legacyImport(e,value=>{stage=value;});console.log("Legacy import completed",traceId,JSON.stringify({sourceRecords:result.sourceRecords,imported:result.imported,needsReview:result.needsReview,skipped:result.skipped}));return json({ok:true,traceId,...result},200,h);}catch(err){const detail=err instanceof Error?err.message:String(err);console.error("Legacy import failed",traceId,JSON.stringify({stage,detail,stack:err instanceof Error?err.stack:undefined}));return json({error:"Legacy import failed",traceId,stage,detail},502,h);}}
if(u.pathname==="/admin/legacy/notify"&&r.method==="POST"){if(!await adminOK(r,e))return json({error:"Unauthorized"},401,h);const b=await r.json().catch(()=>({}));if(b.confirm!==true)return json({error:"Explicit confirm:true required"},400,h);if(!e.RESEND_API_KEY||!e.EMAIL_FROM)return json({error:"Email delivery is not configured"},503,h);const notificationSetting=await e.DB.prepare("SELECT value FROM tw_legacy_migration_settings WHERE key='notifications_paused'").first();if(notificationSetting?.value==="true")return json({error:"Legacy activation notifications are paused in Admin settings."},423,h);const limit=Math.min(25,Math.max(1,Number(b.limit)||10));const rows=await e.DB.prepare("SELECT id,legacy_account_id,role,full_name,email FROM tw_accounts WHERE legacy_account_id IS NOT NULL AND legacy_status='ready' AND activation_sent_at IS NULL ORDER BY role,id LIMIT ?").bind(limit).all();let sent=0,failed=0;for(const a of rows.results||[]){try{const t=await issue(e,a,"legacy_activation",72),link=e.APP_BASE_URL+"/activate-account.html?token="+t;await send(e,a.email,"Activate your TERAJUWORKS account",'<p>Hello '+a.full_name.replace(/[&<>"]/g,"")+',</p><p>Your existing TERAJUWORKS account is ready. Activate it and choose a new password:</p><p><a href="'+link+'">Activate my account</a></p><p>Your existing account ID remains '+a.legacy_account_id+'.</p><p>This link expires in 72 hours and can only be used once.</p>');await e.DB.prepare("UPDATE tw_accounts SET activation_sent_at=CURRENT_TIMESTAMP,legacy_status='notified' WHERE id=?").bind(a.id).run();sent++;}catch(err){failed++;}}const remaining=await e.DB.prepare("SELECT COUNT(*) n FROM tw_accounts WHERE legacy_account_id IS NOT NULL AND legacy_status='ready' AND activation_sent_at IS NULL").first();return json({ok:true,sent,failed,selected:(rows.results||[]).length,remaining:remaining?.n||0},200,h);}
if(u.pathname==="/auth/activate-legacy"&&r.method==="POST"){const b=await r.json().catch(()=>({})),password=String(b.password||"");if(password.length<9)return json({error:"Password must be at least 9 characters"},400,h);const row=await e.DB.prepare("SELECT t.id token_id,a.* FROM tw_auth_tokens t JOIN tw_accounts a ON a.id=t.account_id WHERE t.token_hash=? AND t.purpose='legacy_activation' AND t.expires_at>CURRENT_TIMESTAMP AND a.legacy_account_id IS NOT NULL AND a.legacy_status='notified'").bind(await sha(String(b.token||""))).first();if(!row)return json({error:"Activation link is invalid or expired"},400,h);const salt=token(16),hash=await pw(password,salt);await e.DB.batch([e.DB.prepare("UPDATE tw_accounts SET password_hash=?,password_salt=?,password_iterations=100000,email_verified_at=COALESCE(email_verified_at,CURRENT_TIMESTAMP),legacy_status='active',updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(hash,salt,row.id),e.DB.prepare("DELETE FROM tw_auth_tokens WHERE id=?").bind(row.token_id)]);const a={id:row.id,role:row.role,full_name:row.full_name,email:row.email},st=await session(e,a);return json({ok:true,account:{id:row.legacy_account_id,role:row.role,name:row.full_name,email:row.email}},200,{...h,"Set-Cookie":cookie("tw_session",st,2592000)});}

if(u.pathname.startsWith("/api/"))return proxyLegacyApi(r,e,u,h);
if(u.pathname==="/auth/me"){const a=await current(r,e);return json({account:a||null},a?200:401,h);}
if(u.pathname==="/auth/logout"&&r.method==="POST"){const t=decodeURIComponent(getCookie(r,"tw_session")||"");if(t)await e.DB.prepare("DELETE FROM tw_sessions WHERE token_hash=?").bind(await sha(t)).run();return json({ok:true},200,{...h,"Set-Cookie":cookie("tw_session","",0)});}

if(u.pathname==="/auth/legacy-signup"&&r.method==="POST"){
 const b=await r.json().catch(()=>({})),role=String(b.role||"").toLowerCase(),email=String(b.email||"").trim().toLowerCase(),name=String(b.name||"").trim().slice(0,160),phone=String(b.phone||"").trim(),country=String(b.country||"").trim().toUpperCase();
 const dialCodes={MY:"60",SG:"65",ID:"62",TH:"66",PH:"63",VN:"84",BN:"673"},dial=dialCodes[country]||"",digits=phone.replace(/\D/g,""),normalized=phone.startsWith("+")?"+"+digits:digits.startsWith(dial)?"+"+digits:"+"+dial+digits.replace(/^0+/,""),national=normalized.slice(dial.length+1);
 if(!roleOK(role)||!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)||name.length<2||!dial||!normalized.startsWith("+"+dial)||!/^\d{7,12}$/.test(national)||/^(\d)\1+$/.test(national)||(country==="MY"&&national==="123456789"))return json({error:"Enter a valid name, email, phone number and country."},400,h);
 if(!await rate(e,r,"legacy-signup"))return json({error:"Try again later."},429,h);
 if(await e.DB.prepare("SELECT id FROM tw_accounts WHERE email=? COLLATE NOCASE").bind(email).first())return json({error:"Unable to create account with these details."},409,h);
 let id="";
 for(let attempt=0;attempt<8;attempt++){
  const candidate=(role==="homeowner"?"HME":"CTR")+"-"+new Date().toISOString().slice(0,10).replace(/-/g,"")+"-"+token(3).slice(0,6).toUpperCase();
  if(!await e.DB.prepare("SELECT id FROM tw_accounts WHERE id=? OR legacy_account_id=?").bind(candidate,candidate).first()){id=candidate;break;}
 }
 if(!id)return json({error:"Unable to generate a unique account ID."},503,h);
 const profile={name,email,phone:normalized},now=new Date().toISOString();
 const account={id,legacy_account_id:id,role,full_name:name,email,phone:normalized,country,created_at:now};
 try{
  await e.DB.prepare("INSERT INTO tw_accounts(id,legacy_account_id,role,full_name,email,phone,country,profile_json,legacy_status,password_hash,password_salt,email_verified_at) VALUES(?,?,?,?,?,?,?,?, 'new',NULL,NULL,NULL)").bind(id,id,role,name,email,normalized,country,JSON.stringify(profile)).run();
  const record=legacyAccountRecord(account);
  await saveLegacyAccountRecord(e,account,record);
  const sessionToken=await session(e,account);
  let emailSent=false,emailReason="Email service is not configured.";
  if(e.RESEND_API_KEY&&e.EMAIL_FROM){try{await send(e,email,"Your TERAJUWORKS "+(role==="homeowner"?"Homeowner":"Contractor")+" ID: "+id,'<p>Hello '+name.replace(/[&<>"]/g,"")+',</p><p>Your TERAJUWORKS workspace has been created.</p><p><strong>Your account ID: '+id+'</strong></p><p>Keep this ID to sign in to your workspace.</p>');emailSent=true;emailReason="";}catch{emailReason="Welcome email could not be sent.";}}
  const whatsapp=await sendWelcomeWhatsApp(e,{role,id,name,phone:normalized,country}).catch(()=>({sent:false,reason:"Welcome WhatsApp message could not be sent."}));
  return json({success:true,role,id,record,emailSent,emailReason,whatsappSent:whatsapp.sent,whatsappReason:whatsapp.sent?"":whatsapp.reason,whatsappMessageId:whatsapp.messageId||null},201,{...h,"Set-Cookie":cookie("tw_session",sessionToken,2592000)});
 }catch(error){
  console.error("Legacy account signup failed",error instanceof Error?error.message:String(error));
  await e.DB.prepare("DELETE FROM tw_accounts WHERE id=?").bind(id).run().catch(()=>{});
  return json({error:"Unable to create the account right now. Please try again."},503,h);
 }
}

if(u.pathname==="/auth/legacy-login"&&r.method==="POST"){
 const b=await r.json().catch(()=>({})),role=String(b.role||"").toLowerCase(),id=String(b.id||"").trim().toUpperCase();
 if(!roleOK(role)||!id||!id.startsWith(role==="homeowner"?"HME-":"CTR-")||!await rate(e,r,"legacy-login"))return json({error:"Invalid account ID or try again later."},401,h);
 const a=await e.DB.prepare("SELECT * FROM tw_accounts WHERE (id=? OR legacy_account_id=?) AND role=? LIMIT 1").bind(id,id,role).first();
 if(!a||a.password_hash)return json({error:"Account ID not found. Use the registered sign-in method."},404,h);
 let rows=(await e.DB.prepare("SELECT chunk_index,chunk_count,payload FROM tw_legacy_record_chunks WHERE account_id=? ORDER BY chunk_index").bind(a.id).all()).results||[];
 let record=null;
 if(rows.length){
  const count=Number(rows[0].chunk_count);
  if(!Number.isInteger(count)||count<1||rows.length!==count||rows.some((x,i)=>Number(x.chunk_index)!==i||Number(x.chunk_count)!==count))return json({error:"Account data is incomplete. Contact support."},409,h);
  try{record=JSON.parse(rows.map(x=>x.payload).join(""));}catch{return json({error:"Account data is invalid. Contact support."},409,h);}
 }else{
  record=legacyAccountRecord(a);
  try{await saveLegacyAccountRecord(e,a,record);}catch(error){console.error("Legacy account first-use provisioning failed",String(error));return json({error:"Account data is being prepared. Please try again shortly."},503,h);}
 }
 const idKey=role==="homeowner"?"homeownerId":"contractorId";
 if(record.role!==role||String(record[idKey]||"").toUpperCase()!==String(a.legacy_account_id||a.id).toUpperCase())return json({error:"Account identity could not be verified."},409,h);
 const sessionToken=await session(e,a);
 return json({success:true,record,account:{id:a.legacy_account_id||a.id,role,name:a.full_name,email:a.email}},200,{...h,"Set-Cookie":cookie("tw_session",sessionToken,2592000)});
}
if(u.pathname==="/auth/signup"&&r.method==="POST"){const b=await r.json(),role=b.role,email=String(b.email||"").trim().toLowerCase(),name=String(b.name||"").trim(),password=String(b.password||"");if(!roleOK(role)||!/^\S+@\S+\.\S+$/.test(email)||name.length<2||password.length<9)return json({error:"Enter a valid name, email and password (minimum 9 characters)."},400,h);if(!await rate(e,r,"signup"))return json({error:"Try again later"},429,h);if(await e.DB.prepare("SELECT id FROM tw_accounts WHERE email=? COLLATE NOCASE").bind(email).first())return json({error:"Unable to create account with these details"},409,h);const legacyId=String(b.legacyAccountId||"").trim().toUpperCase();const id=legacyId||((role==="homeowner"?"HME":"CTR")+"-"+new Date().toISOString().slice(0,10).replace(/-/g,"")+"-"+token(3).slice(0,6).toUpperCase());if(legacyId&&!/^(HME|CTR)-[A-Z0-9-]{6,40}$/.test(legacyId))return json({error:"Invalid legacy account reference"},400,h);const salt=token(16),hash=await pw(password,salt);await e.DB.prepare("INSERT INTO tw_accounts(id,legacy_account_id,role,full_name,email,password_hash,password_salt) VALUES(?,?,?,?,?,?,?)").bind(id,legacyId||null,role,name,email,hash,salt).run();const a={id,role,full_name:name,email};const v=await issue(e,a,"verify_email");const link=e.APP_BASE_URL+"/verify-email.html?token="+v;try{await send(e,email,"Verify your TERAJUWORKS account",'<p>Hello '+name.replace(/[&<>"]/g,"")+',</p><p><a href="'+link+'">Verify your email address</a></p>');}catch(err){return json({ok:true,verificationEmailSent:false,message:"Account created. Email verification delivery is pending configuration."},201,h);}return json({ok:true,verificationEmailSent:true,account:{id,role,name,email}},201,h);}
if(u.pathname==="/auth/login"&&r.method==="POST"){const b=await r.json(),role=b.role,email=String(b.email||"").trim().toLowerCase(),password=String(b.password||"");if(!roleOK(role)||!await rate(e,r,"login"))return json({error:"Invalid email or password"},401,h);const a=await e.DB.prepare("SELECT * FROM tw_accounts WHERE email=? COLLATE NOCASE AND role=?").bind(email,role).first();if(!a||!a.password_hash||await pw(password,a.password_salt,a.password_iterations)!==a.password_hash)return json({error:"Invalid email or password"},401,h);if(!a.email_verified_at)return json({error:"Please verify your email before signing in"},403,h);const t=await session(e,a);return json({ok:true,account:{id:a.id,role:a.role,name:a.full_name,email:a.email}},200,{...h,"Set-Cookie":cookie("tw_session",t,2592000)});}
if(u.pathname==="/auth/resend-activation"&&r.method==="POST"){const b=await r.json().catch(()=>({})),email=String(b.email||"").trim().toLowerCase(),role=b.role;if(!roleOK(role)||!await rate(e,r,"resend-activation"))return json({ok:true,message:"If the account is eligible, an activation email will be sent."},200,h);const a=await e.DB.prepare("SELECT * FROM tw_accounts WHERE email=? COLLATE NOCASE AND role=? AND legacy_account_id IS NOT NULL AND legacy_status IN ('ready','notified') AND email_verified_at IS NULL").bind(email,role).first();if(a){try{const t=await issue(e,a,"legacy_activation",72),link=e.APP_BASE_URL+"/activate-account.html?token="+t;await send(e,email,"Activate your TERAJUWORKS account",'<p>Hello '+a.full_name.replace(/[&<>"]/g,"")+',</p><p><a href="'+link+'">Activate your existing account</a></p><p>Your account ID and saved records remain unchanged. This link expires in 72 hours.</p>');await e.DB.prepare("UPDATE tw_accounts SET activation_sent_at=CURRENT_TIMESTAMP,legacy_status='notified' WHERE id=?").bind(a.id).run();}catch(err){return json({error:"Email delivery is temporarily unavailable"},503,h);}}return json({ok:true,message:"If the account is eligible, an activation email will be sent."},200,h);}
if(u.pathname==="/auth/resend-verification"&&r.method==="POST"){const b=await r.json().catch(()=>({})),email=String(b.email||"").trim().toLowerCase(),role=b.role;if(!roleOK(role)||!await rate(e,r,"resend-verification"))return json({ok:true,message:"If the account requires verification, an email will be sent."},200,h);const a=await e.DB.prepare("SELECT * FROM tw_accounts WHERE email=? COLLATE NOCASE AND role=? AND email_verified_at IS NULL").bind(email,role).first();if(a){try{const legacy=!!a.legacy_account_id,purpose=legacy?"legacy_activation":"verify_email",page=legacy?"activate-account.html":"verify-email.html",t=await issue(e,a,purpose,legacy?72:24),link=e.APP_BASE_URL+"/"+page+"?token="+t;await send(e,email,legacy?"Activate your TERAJUWORKS account":"Verify your TERAJUWORKS account",'<p>Hello '+a.full_name.replace(/[&<>"]/g,"")+',</p><p><a href="'+link+'">'+(legacy?"Activate your existing account":"Verify your email address")+'</a></p>');if(legacy)await e.DB.prepare("UPDATE tw_accounts SET activation_sent_at=CURRENT_TIMESTAMP,legacy_status='notified' WHERE id=?").bind(a.id).run();}catch(err){return json({error:"Email delivery is temporarily unavailable"},503,h);}}return json({ok:true,message:"If the account requires verification, an email will be sent."},200,h);}
if(u.pathname==="/auth/verify"&&r.method==="POST"){const b=await r.json(),hash=await sha(String(b.token||"")),row=await e.DB.prepare("SELECT * FROM tw_auth_tokens WHERE token_hash=? AND purpose='verify_email' AND expires_at>CURRENT_TIMESTAMP").bind(hash).first();if(!row)return json({error:"Verification link is invalid or expired"},400,h);await e.DB.batch([e.DB.prepare("UPDATE tw_accounts SET email_verified_at=CURRENT_TIMESTAMP WHERE id=?").bind(row.account_id),e.DB.prepare("DELETE FROM tw_auth_tokens WHERE id=?").bind(row.id)]);return json({ok:true},200,h);}
if(u.pathname==="/auth/forgot"&&r.method==="POST"){const b=await r.json(),email=String(b.email||"").trim().toLowerCase();if(await rate(e,r,"forgot")){const a=await e.DB.prepare("SELECT * FROM tw_accounts WHERE email=? COLLATE NOCASE AND role=?").bind(email,b.role).first();if(a){const t=await issue(e,a,"reset_password",1),link=e.APP_BASE_URL+"/reset-password.html?token="+t;await send(e,email,"Reset your TERAJUWORKS password",'<p><a href="'+link+'">Reset password</a></p>');}}return json({ok:true,message:"If the account exists, instructions will be sent."},200,h);}
if(u.pathname==="/auth/reset"&&r.method==="POST"){const b=await r.json(),p=String(b.password||""),hash=await sha(String(b.token||""));if(p.length<9)return json({error:"Password must be at least 9 characters"},400,h);const row=await e.DB.prepare("SELECT * FROM tw_auth_tokens WHERE token_hash=? AND purpose='reset_password' AND expires_at>CURRENT_TIMESTAMP").bind(hash).first();if(!row)return json({error:"Reset link is invalid or expired"},400,h);const salt=token(16),ph=await pw(p,salt);await e.DB.batch([e.DB.prepare("UPDATE tw_accounts SET password_hash=?,password_salt=?,password_iterations=100000,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(ph,salt,row.account_id),e.DB.prepare("DELETE FROM tw_auth_tokens WHERE id=?").bind(row.id),e.DB.prepare("DELETE FROM tw_sessions WHERE account_id=?").bind(row.account_id)]);return json({ok:true},200,h);}
return json({error:"Not found"},404,h);}};
