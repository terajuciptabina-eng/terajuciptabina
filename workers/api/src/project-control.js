async function handler(req, res, env) {
  res.setHeader('Access-Control-Allow-Methods', 'GET, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!['GET','PUT','DELETE'].includes(req.method)) return res.status(405).json({message:'Method not allowed'});
  if (!env.AUTH_PROXY_SECRET || req.headers['x-teraju-auth-proxy-secret'] !== env.AUTH_PROXY_SECRET) return res.status(401).json({message:'Authenticated gateway required.'});
  const proxyRole=String(req.headers['x-teraju-account-role']||'').toLowerCase();
  const proxyId=String(req.headers['x-teraju-account-id']||'').trim().toUpperCase();
  if(proxyRole!=='contractor'||!proxyId)return res.status(401).json({message:'Authenticated contractor context required.'});

  const dataBranch = 'main';
  const validPlanner = x => x === 'build' || x === 'renovation';
  const clean = x => String(x || '').trim();
  const pathFor = (id,type,qid) => `data/project-control/contractors/${encodeURIComponent(id)}/${encodeURIComponent(type)}/${encodeURIComponent(qid)}.json`;
  const progressPathFor = (id,type,qid) => `data/project-control/contractors/${encodeURIComponent(id)}/${encodeURIComponent(type)}/${encodeURIComponent(qid)}.progress.json`;

  const encoder = new TextEncoder();
  const digest = async text => {
    const bytes = await crypto.subtle.digest("SHA-256", encoder.encode(text));
    return Array.from(new Uint8Array(bytes)).map(x=>x.toString(16).padStart(2,"0")).join("");
  };
  const pathOwner = path => {
    const progress = String(path).match(/^data\/project-control\/contractors\/([^/]+)\/(build|renovation)\/([^/]+)\.progress\.json$/);
    if (progress) return {id:decodeURIComponent(progress[1]).toUpperCase(),type:progress[2],qid:decodeURIComponent(progress[3]),kind:"progress"};
    const match = String(path).match(/^data\/project-control\/contractors\/([^/]+)\/(build|renovation)\/([^/]+)\.json$/);
    if (match) return {id:decodeURIComponent(match[1]).toUpperCase(),type:match[2],qid:decodeURIComponent(match[3]),kind:"project"};
    const account = String(path).match(/^data\/users\/contractors\/([^/]+)\.json$/);
    if (account) return {id:decodeURIComponent(account[1]).toUpperCase(),kind:"account"};
    return null;
  };
  async function accountRow(id) {
    return env.DB.prepare("SELECT id,legacy_account_id,role,full_name,email,country,profile_json,updated_at FROM tw_accounts WHERE (id=? OR legacy_account_id=?) AND role='contractor' LIMIT 1").bind(id,id).first();
  }
  async function loadChunks(table, keyColumn, key) {
    const rows = (await env.DB.prepare("SELECT chunk_index,chunk_count,payload FROM "+table+" WHERE "+keyColumn+"=? ORDER BY chunk_index").bind(key).all())?.results || [];
    if (!rows.length) return null;
    const count=Number(rows[0].chunk_count);
    if(!Number.isInteger(count)||count<1||rows.length!==count||rows.some((row,index)=>Number(row.chunk_index)!==index||Number(row.chunk_count)!==count))throw new Error("Stored D1 chunks are incomplete.");
    return rows.map(row=>row.payload).join("");
  }
  async function readD1Path(path) {
    const parsed=pathOwner(path);
    if(!parsed)return {status:404,data:null,text:""};
    if(parsed.kind==="account"){
      const account=await accountRow(parsed.id);
      if(!account)return {status:404,data:null,text:""};
      const text=await loadChunks("tw_legacy_record_chunks","account_id",account.id);
      if(text===null)return {status:404,data:null,text:""};
      return {status:200,data:{sha:await digest(text),content:Buffer.from(text,"utf8").toString("base64"),encoding:"base64"},text};
    }
    const sourcePath=path;
    const row=await env.DB.prepare("SELECT source_sha256,payload_sha256,migration_status FROM tw_app_records WHERE source_path=?").bind(sourcePath).first();
    if(!row||!["verified","active"].includes(row.migration_status))return {status:404,data:null,text:""};
    const text=await loadChunks("tw_app_record_chunks","source_path",sourcePath);
    if(text===null)return {status:409,data:null,text:""};
    return {status:200,data:{sha:row.source_sha256,content:Buffer.from(text,"utf8").toString("base64"),encoding:"base64"},text};
  }
  async function writeD1Path(path, options={}) {
    const parsed=pathOwner(path);
    if(!parsed||parsed.kind==="account")return {status:400,data:{message:"Unsupported D1 record path."}};
    const body=JSON.parse(options.body||"{}");
    const existing=await readD1Path(path);
    if(options.method==="DELETE"){
      if(existing.status!==200)return {status:404,data:{message:"Record not found."}};
      await env.DB.batch([
        env.DB.prepare("DELETE FROM tw_app_record_chunks WHERE source_path=?").bind(path),
        env.DB.prepare("DELETE FROM tw_app_records WHERE source_path=?").bind(path)
      ]);
      return {status:200,data:{success:true}};
    }
    let text;
    try{text=Buffer.from(String(body.content||""),"base64").toString("utf8");JSON.parse(text);}
    catch{return {status:400,data:{message:"Invalid JSON record."}};}
    if(body.sha&&existing.status===200&&body.sha!==existing.data.sha)return {status:409,data:{message:"Record changed since it was read."}};
    const account=await accountRow(parsed.id);
    const payloadHash=await digest(text),sourceHash=payloadHash;
    const chunks=[];
    const chars=Array.from(text);
    for(let offset=0;offset<chars.length;offset+=30000)chunks.push(chars.slice(offset,offset+30000).join(""));
    if(!chunks.length)chunks.push("");
    await env.DB.batch([
      env.DB.prepare("INSERT INTO tw_app_records(source_path,record_type,owner_account_id,owner_legacy_id,owner_role,planner_type,source_commit_sha,source_sha256,payload_sha256,payload_bytes,chunk_count,migration_status,verified_at,updated_at) VALUES(?,?,?,?,?,?,NULL,?,?,?,?, 'active',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) ON CONFLICT(source_path) DO UPDATE SET record_type=excluded.record_type,owner_account_id=excluded.owner_account_id,owner_legacy_id=excluded.owner_legacy_id,owner_role=excluded.owner_role,planner_type=excluded.planner_type,source_sha256=excluded.source_sha256,payload_sha256=excluded.payload_sha256,payload_bytes=excluded.payload_bytes,chunk_count=excluded.chunk_count,migration_status='active',verified_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP")
        .bind(path,parsed.kind==="progress"?"project_progress":"project_control",account?.id||null,parsed.id,"contractor",parsed.type,sourceHash,payloadHash,encoder.encode(text).length,chunks.length),
      env.DB.prepare("DELETE FROM tw_app_record_chunks WHERE source_path=?").bind(path),
      ...chunks.map((payload,index)=>env.DB.prepare("INSERT INTO tw_app_record_chunks(source_path,chunk_index,chunk_count,payload) VALUES(?,?,?,?)").bind(path,index,chunks.length,payload))
    ]);
    return {status:200,data:{sha:sourceHash,content:{sha:sourceHash}}};
  }
  async function github(path, options={}) {
    const method=options.method||"GET";
    const result=method==="PUT"||method==="DELETE"?await writeD1Path(path,{...options,method}):await readD1Path(path);
    return {response:{status:result.status,ok:result.status>=200&&result.status<300},data:result.data};
  }
  async function githubRaw(path) {
    const result=await readD1Path(path);
    return {response:{status:result.status,ok:result.status>=200&&result.status<300},text:result.text};
  }

  async function read(id,type,qid){
    const path=pathFor(id,type,qid);
    const result=await github(path,{ref:dataBranch});
    if(result.response.status===404)return{record:null,sha:null,status:404};
    if(!result.response.ok)return{record:null,sha:null,status:502};
    const content=result.data?.content?Buffer.from(result.data.content,'base64').toString('utf8'):'';
    try{return{record:content?JSON.parse(content):null,sha:result.data?.sha||null,status:200};}
    catch{return{record:null,sha:null,status:502};}
  }
  const CURRENCY_BY_COUNTRY={MY:{name:'Malaysia',currency:'MYR',symbol:'RM',locale:'en-MY'},SG:{name:'Singapore',currency:'SGD',symbol:'S$',locale:'en-SG'},ID:{name:'Indonesia',currency:'IDR',symbol:'Rp',locale:'id-ID'},TH:{name:'Thailand',currency:'THB',symbol:'฿',locale:'th-TH'},PH:{name:'Philippines',currency:'PHP',symbol:'₱',locale:'en-PH'},VN:{name:'Vietnam',currency:'VND',symbol:'₫',locale:'vi-VN'},BN:{name:'Brunei',currency:'BND',symbol:'B$',locale:'en-BN'}};
  function rawCountryOf(value){
    const values=[value?.countryCode,value?.country,value?.projectCountry?.countryCode,value?.plannerState?.projectCountry?.countryCode,value?.plannerState?.countryCode,value?.contract?.countryCode,value?.contract?.projectCountry?.countryCode,value?.workProgram?.countryCode,value?.workProgram?.projectCountry?.countryCode].map(v=>String(v||'').trim().toUpperCase()).filter(Boolean);
    if(!values.length)return '';
    return values.some(code=>code!==values[0])?'CONFLICT':values[0];
  }
  function countryOf(value){const code=rawCountryOf(value);return CURRENCY_BY_COUNTRY[code]?code:''}
  function currencyOf(value){
    const values=[value?.currency,value?.projectCountry?.currency,value?.plannerState?.projectCountry?.currency,value?.contract?.currency,value?.contract?.projectCountry?.currency,value?.workProgram?.currency,value?.workProgram?.projectCountry?.currency].map(v=>String(v||'').trim().toUpperCase()).filter(Boolean);
    if(!values.length)return '';
    return values.some(code=>code!==values[0])?'CONFLICT':values[0];
  }
  function symbolOf(value){
    const values=[value?.currencySymbol,value?.projectCountry?.symbol,value?.contract?.currencySymbol,value?.contract?.projectCountry?.symbol,value?.workProgram?.currencySymbol,value?.workProgram?.projectCountry?.symbol].map(v=>String(v||'').trim()).filter(Boolean);
    if(!values.length)return '';
    return values.some(symbol=>symbol!==values[0])?'CONFLICT':values[0];
  }
  async function readAccountEstimate(id,type,qid){
    const path=`data/users/contractors/${encodeURIComponent(id)}.json`;
    const result=await github(path,{ref:dataBranch});
    if(result.response.status===404)return{status:404};
    if(!result.response.ok)return{status:502};
    // GitHub Contents API omits the Base64 body for files larger than 1 MB
    // (encoding: "none"). Account records grow as Cost Estimates are saved, so
    // Project Control must use the raw file endpoint in that case instead of
    // treating a valid large account as an unreadable / unverifiable market.
    let accountText='';
    if(typeof result.data?.content==='string'&&result.data.content.length){
      try{accountText=Buffer.from(result.data.content,'base64').toString('utf8')}catch{return{status:502,message:'Unable to decode contractor account record from GitHub storage.'}}
    }else{
      let raw;
      try{raw=await githubRaw(path)}
      catch{return{status:502,message:'Unable to read contractor account record from D1 storage.'}}
      if(!raw.response.ok)return{status:502,message:'Unable to read contractor account record from D1 storage.'};
      try{accountText=raw.text}catch{return{status:502,message:'Unable to read contractor account record from D1 storage.'}}
    }
    let account;
    try{account=JSON.parse(accountText)}catch{return{status:502,message:'Contractor account record is not valid JSON.'}}
    const accountCountry=String(account?.country||'MY').trim().toUpperCase();
    if(!CURRENCY_BY_COUNTRY[accountCountry])return{status:409,message:'Contractor account country is not verified. Set the registered country in Admin before using Project Control.'};
    const list=Array.isArray(account?.plannerRecords?.[type])?account.plannerRecords[type]:[];
    const estimate=list.find(q=>String(q?.quotationId||'')===qid);
    if(!estimate)return{status:404,message:'Source Cost Estimate not found for this Project Control record.'};
    const estimateRawCountry=rawCountryOf(estimate),estimateCountry=countryOf(estimate)||(estimateRawCountry?'UNSUPPORTED':'MY');
    if(estimateCountry!==accountCountry)return{status:409,message:'Source Cost Estimate country does not match the registered contractor account.'};
    const expected=CURRENCY_BY_COUNTRY[accountCountry],storedCurrency=currencyOf(estimate)||(accountCountry==='MY'?'MYR':'');
    if(storedCurrency!==expected.currency)return{status:409,message:'Source Cost Estimate currency is missing or does not match its registered country.'};
    return{status:200,accountCountry,estimate,expected};
  }

  async function readProgress(id,type,qid,includeSha=false){
    const path=progressPathFor(id,type,qid);
    const raw=await githubRaw(path);
    if(raw.response.status===404)return{progress:null,sha:null,status:404};
    if(!raw.response.ok)return{progress:null,sha:null,status:502};
    const rawText=raw.text;
    let progress;
    try{
      progress=JSON.parse(rawText);
    }catch(parseError){
      // Recover the exact legacy corruption caused by writing literal backslash+n.
      // Do not strip arbitrary characters or attempt a lossy repair.
      const legacySuffix=String.fromCharCode(92)+'n';
      if(!rawText.endsWith(legacySuffix))throw parseError;
      progress=JSON.parse(rawText.slice(0,-legacySuffix.length));
    }
    let sha=null;
    if(includeSha){
      const meta=await github(path,{ref:dataBranch});
      if(!meta.response.ok)return{progress:null,sha:null,status:502};
      sha=meta.data?.sha||null;
    }
    return{progress,sha,status:200};
  }

  async function saveProgress(id,type,qid,incoming){
    const path=progressPathFor(id,type,qid);
    let latest=await readProgress(id,type,qid,true);
    const progress={schemaVersion:4,recordType:'progress',quotationId:qid,
      history:incoming.history&&typeof incoming.history==='object'?incoming.history:{},
      validDates:incoming.validDates&&typeof incoming.validDates==='object'?incoming.validDates:{},
      updatedAt:new Date().toISOString()};
    for(let attempt=0;attempt<5;attempt++){
      const body={message:`Save progress ${type} ${qid}`,content:Buffer.from(JSON.stringify(progress,null,2)+'\n').toString('base64'),branch:dataBranch};
      if(latest.sha)body.sha=latest.sha;
      const updated=await github(path,{method:'PUT',ref:dataBranch,body:JSON.stringify(body)});
      if(updated.response.ok)return{progress,sha:updated.data?.content?.sha||latest.sha};
      if(updated.response.status!==409){
        const status=updated.response.status||502;
        const message=typeof updated.data?.message==='string'?updated.data.message:'Unknown GitHub storage error.';
        throw Object.assign(new Error(message),{githubStatus:status,githubData:updated.data});
      }
      latest=await readProgress(id,type,qid,true);
      if(latest.status!==200&&latest.status!==404)throw Object.assign(new Error('Unable to refresh progress storage after a GitHub conflict.'),{githubStatus:502});
    }
    throw Object.assign(new Error('Progress save conflicted repeatedly with another progress write.'),{githubStatus:409});
  }

  try{
    const source=req.method==='GET'||req.method==='DELETE'?req.query:(req.body||{});
    if(clean(source?.id).toUpperCase()!==proxyId)return res.status(403).json({message:'Account ownership check failed.'});
    const id=clean(source?.id).toUpperCase();
    const type=clean(source?.plannerType).toLowerCase();
    const quotationId=clean(source?.quotationId);
    if(!id||!validPlanner(type)||!quotationId)return res.status(400).json({message:'Missing contractor id, planner type or quotationId.'});

    const current=await read(id,type,quotationId);
    let market=null;
    if(req.method==='PUT'||req.method==='GET'){
      market=await readAccountEstimate(id,type,quotationId);
      if(market.status!==200)return res.status(market.status).json({message:market.message||(market.status===404?'Contractor account or source estimate not found.':'Unable to verify source Cost Estimate market.')});
      const expectedCountry=market.accountCountry,expectedCurrency=market.expected.currency;
      for(const item of [source?.record?.contract,source?.record?.workProgram].filter(x=>x&&typeof x==='object')){
        const itemRawCountry=rawCountryOf(item),itemCountry=countryOf(item),itemCurrency=currencyOf(item),itemSymbol=symbolOf(item);
        if(itemRawCountry&&!itemCountry)return res.status(409).json({message:'Project Control contains an unsupported country code.'});
        if(itemCountry&&itemCountry!==expectedCountry)return res.status(409).json({message:'Project Control country does not match the registered account and source Cost Estimate.'});
        if(itemCurrency&&itemCurrency!==expectedCurrency)return res.status(409).json({message:'Project Control currency does not match the registered account and source Cost Estimate.'});
        if(itemSymbol&&itemSymbol!==market.expected.symbol)return res.status(409).json({message:'Project Control currency symbol does not match the registered account and source Cost Estimate.'});
      }
      const old=current.record;
      if(old){
        const oldRawCountry=rawCountryOf(old),oldNestedRaw=rawCountryOf(old.contract)||rawCountryOf(old.workProgram),oldNestedCountry=countryOf(old.contract)||countryOf(old.workProgram);
        if((oldRawCountry&&!countryOf(old))||(oldNestedRaw&&!oldNestedCountry))return res.status(409).json({message:'Existing Project Control record contains conflicting or unsupported country metadata. It was not overwritten.'});
        const oldCountry=oldNestedCountry||countryOf(old)||String(old.countryCode||'').toUpperCase();
        const oldCurrency=currencyOf(old);
        if(oldCountry&&oldCountry!==expectedCountry)return res.status(409).json({message:'Existing Project Control record belongs to a different country market. It was not overwritten.'});
        if(oldCurrency&&oldCurrency!==expectedCurrency)return res.status(409).json({message:'Existing Project Control record uses a different currency. It was not overwritten.'});
      }
    }
    if(req.method==='GET'){
      const savedProgress=await readProgress(id,type,quotationId);
      const merged=current.record?{...current.record}:null;
      if(merged&&market){
        const projectCountry={countryCode:market.accountCountry,name:market.expected.name,currency:market.expected.currency,symbol:market.expected.symbol,locale:market.expected.locale};
        merged.countryCode=market.accountCountry;merged.currency=market.expected.currency;merged.currencySymbol=market.expected.symbol;
        if(merged.contract)merged.contract={...merged.contract,countryCode:market.accountCountry,currency:market.expected.currency,currencySymbol:market.expected.symbol,projectCountry:{...(merged.contract.projectCountry||{}),...projectCountry}};
        if(merged.workProgram)merged.workProgram={...merged.workProgram,countryCode:market.accountCountry,currency:market.expected.currency,currencySymbol:market.expected.symbol,projectCountry:{...(merged.workProgram.projectCountry||{}),...projectCountry}};
      }
      if(merged&&savedProgress.status===200&&savedProgress.progress)merged.progress=savedProgress.progress;
      return res.status(200).json({success:true,record:merged});
    }

    if(req.method==='DELETE'){
      if(!current.record)return res.status(404).json({message:'Project control record not found.'});
      const updated=await github(pathFor(id,type,quotationId),{
        method:'DELETE',ref:dataBranch,
        body:JSON.stringify({message:`Delete project control ${quotationId}`,sha:current.sha,branch:dataBranch})
      });
      if(!updated.response.ok)return res.status(502).json({message:'Unable to delete project control record.'});
      const savedProgress=await readProgress(id,type,quotationId,true);
      if(savedProgress.status===200&&savedProgress.sha){
        const pd=await github(progressPathFor(id,type,quotationId),{method:'DELETE',ref:dataBranch,body:JSON.stringify({message:`Delete progress ${quotationId}`,sha:savedProgress.sha,branch:dataBranch})});
        if(!pd.response.ok)console.warn('Project progress delete failed:',pd.data);
      }
      return res.status(200).json({success:true,quotationId});
    }

    const payload=source?.record;
    if(!payload||typeof payload!=='object')return res.status(400).json({message:'Missing project control record.'});
    if(payload.progress&&!payload.contract&&!payload.workProgram){
      try{
        const saved=await saveProgress(id,type,quotationId,payload.progress);
        return res.status(200).json({success:true,record:{...(current.record||{schemaVersion:1,recordType:'project-control',contractorId:id,plannerType:type,quotationId}),progress:saved.progress}});
      }catch(error){
        const githubStatus=Number(error?.githubStatus)||502;
        const githubMessage=error?.message||'Unknown GitHub storage error.';
        console.error('Project progress write failed:',{status:githubStatus,message:githubMessage,github:error?.githubData});
        return res.status(githubStatus===409?409:502).json({message:'Unable to save project progress.',storage:{provider:'cloudflare-d1',status:githubStatus,detail:githubMessage}});
      }
    }
    const now=new Date().toISOString();
    const existing=current.record&&typeof current.record==='object'?current.record:{schemaVersion:1,recordType:'project-control',contractorId:id,plannerType:type,quotationId,createdAt:now};
    if(!market?.accountCountry||!market?.expected?.currency||!market?.expected?.symbol)return res.status(409).json({message:'Contractor account country is not verified. Project Control writes are blocked until Admin assigns a registered country.'});
    const record={...existing,schemaVersion:2,recordType:'project-control',contractorId:id,plannerType:type,quotationId,countryCode:market.accountCountry,currency:market.expected.currency,currencySymbol:market.expected.symbol,updatedAt:now};

    if(payload.contract){
      const incoming={...payload.contract,countryCode:market.accountCountry,currency:market.expected.currency,currencySymbol:market.expected.symbol,projectCountry:payload.contract.projectCountry||{countryCode:market.accountCountry,currency:market.expected.currency,symbol:market.expected.symbol}};
      const previous=record.contract&&typeof record.contract==='object'?record.contract:null;
      const sameContract=previous&&JSON.stringify({
        contractNumber:previous.contractNumber||'',
        contractDate:previous.contractDate||'',
        projectStart:previous.projectStart||'',
        projectFinish:previous.projectFinish||'',
        contractSum:Number(previous.contractSum)||0,
        items:Array.isArray(previous.items)?previous.items:[]
      })===JSON.stringify({
        contractNumber:incoming.contractNumber||'',
        contractDate:incoming.contractDate||'',
        projectStart:incoming.projectStart||'',
        projectFinish:incoming.projectFinish||'',
        contractSum:Number(incoming.contractSum)||0,
        items:Array.isArray(incoming.items)?incoming.items:[]
      });
      const existingHistory=Array.isArray(previous?.amendmentHistory)?previous.amendmentHistory:[];
      if(previous&&!sameContract){
        const nextVersion=Math.max(Number(previous.version)||1,1)+1;
        const reason=clean(incoming.amendmentReason)||'Contract amended';
        const historyEntry={
          version:Number(previous.version)||1,
          contractNumber:previous.contractNumber||'',
          contractDate:previous.contractDate||'',
          projectStart:previous.projectStart||'',
          projectFinish:previous.projectFinish||'',
          contractSum:Number(previous.contractSum)||0,
          client:previous.client||{},
          project:previous.project||{},
          items:Array.isArray(previous.items)?previous.items:[],
          confirmedAt:previous.confirmedAt||previous.updatedAt||now,
          amendedAt:now,
          amendmentReason:reason
        };
        incoming.version=nextVersion;
        incoming.amendmentReason=reason;
        incoming.amendmentHistory=[...existingHistory,historyEntry];
        incoming.amendedAt=now;
      }else{
        incoming.version=Number(incoming.version)||1;
        incoming.amendmentHistory=existingHistory;
      }
      delete incoming.amendmentReason;
      record.contract={...incoming,updatedAt:now};
    }
    if(payload.workProgram){
      record.workProgram={...payload.workProgram,countryCode:market.accountCountry,currency:market.expected.currency,currencySymbol:market.expected.symbol,projectCountry:payload.workProgram.projectCountry||{countryCode:market.accountCountry,currency:market.expected.currency,symbol:market.expected.symbol},updatedAt:now};
      delete record.workProgram.versions;
    }
    if(payload.progress){
      const incoming=payload.progress;
      const newHistory=incoming.history&&typeof incoming.history==='object'?incoming.history:{};
      const newValid=incoming.validDates&&typeof incoming.validDates==='object'?incoming.validDates:{};
      record.progress={schemaVersion:4,recordType:'progress',quotationId,history:newHistory,validDates:newValid,updatedAt:now};
    }

    const canonicalProjectCountry={countryCode:market.accountCountry,name:market.expected.name,currency:market.expected.currency,symbol:market.expected.symbol,locale:market.expected.locale};
    for(const key of ['contract','workProgram'])if(record[key]&&typeof record[key]==='object')record[key]={...record[key],countryCode:market.accountCountry,currency:market.expected.currency,currencySymbol:market.expected.symbol,projectCountry:{...(record[key].projectCountry||{}),...canonicalProjectCountry}};
    const content=Buffer.from(JSON.stringify(record,null,2)+'\n').toString('base64');
    const body={message:`Save project control ${type} ${quotationId}`,content,branch:dataBranch};
    if(current.sha)body.sha=current.sha;

    // GitHub Contents updates are SHA-guarded. Other project-control writes (including
    // the development auto-log) may advance main between our read and PUT, so retry
    // the write against the newest file instead of returning a generic save failure.
    let updated=null;
    let latestRecord=record;
    let latestSha=current.sha;
    for(let attempt=0;attempt<3;attempt++){
      const writeBody={...body};
      if(latestSha)writeBody.sha=latestSha;
      updated=await github(pathFor(id,type,quotationId),{
        method:'PUT',ref:dataBranch,body:JSON.stringify(writeBody)
      });
      if(updated.response.ok)break;
      if(updated.response.status!==409)break;
      const refreshed=await read(id,type,quotationId);
      if(refreshed.status!==200||!refreshed.record)break;
      latestRecord={...refreshed.record};
      latestSha=refreshed.sha;
      if(payload.contract)latestRecord.contract=record.contract;
      if(payload.workProgram)latestRecord.workProgram=record.workProgram;
      if(payload.progress)latestRecord.progress=record.progress;
      latestRecord.schemaVersion=1;
      latestRecord.recordType='project-control';
      latestRecord.contractorId=id;
      latestRecord.plannerType=type;
      latestRecord.quotationId=quotationId;
      latestRecord.updatedAt=now;
      const refreshedContent=Buffer.from(JSON.stringify(latestRecord,null,2)+'\\n').toString('base64');
      body.content=refreshedContent;
    }
    if(!updated?.response?.ok){
      const githubStatus=updated?.response?.status||502;
      const githubMessage=typeof updated?.data?.message==='string'?updated.data.message:'Unknown GitHub storage error.';
      console.error('Project control write failed:',{status:githubStatus,message:githubMessage,github:updated?.data});
      return res.status(githubStatus===409?409:502).json({
        message:'Unable to save project control record.',
        storage:{provider:'github',status:githubStatus,detail:githubMessage}
      });
    }
    return res.status(200).json({success:true,record:latestRecord});
  }catch(error){
    console.error('project control storage error:',error);
    return res.status(500).json({message:'Unable to process project control record.'});
  }
}

export async function handleProjectControl(request, env, cors) {
  const url=new URL(request.url), headers={};
  for(const [key,value] of request.headers.entries())headers[key.toLowerCase()]=value;
  const req={method:request.method,headers,query:Object.fromEntries(url.searchParams.entries()),body:["GET","HEAD"].includes(request.method)?undefined:await request.json().catch(()=>({}))};
  let statusCode=200;
  const responseHeaders=new Headers(cors||{});
  const res={
    setHeader(name,value){responseHeaders.set(name,String(value));return this;},
    status(code){statusCode=code;return this;},
    json(value){responseHeaders.set("Content-Type","application/json; charset=utf-8");responseHeaders.set("Cache-Control","no-store");return new Response(JSON.stringify(value),{status:statusCode,headers:responseHeaders});},
    end(){return new Response(null,{status:statusCode,headers:responseHeaders});}
  };
  return await handler(req,res,env);
}
