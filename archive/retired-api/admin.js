export default async function handler(req,res){
  const allowedOrigins = new Set(['https://terajuciptabina-eng.github.io', 'https://terajuciptabina.vercel.app', 'https://terajuciptabina.hellogomogie.com', 'https://terajuworks.hellogomogie.com']);
  const requestOrigin = String(req?.headers?.origin || '');
  res.setHeader('Access-Control-Allow-Origin', allowedOrigins.has(requestOrigin) ? requestOrigin : 'https://terajuciptabina-eng.github.io');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods','GET,POST,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Content-Type,X-Admin-Key,X-Admin-Username,X-Admin-Password');
  if(req.method==='OPTIONS')return res.status(200).end();
  if(!['GET','POST','PUT','DELETE'].includes(req.method))return res.status(405).json({message:'Method not allowed.'});
  if(String(req.query?.public||'')==='arqenvo-visitor-insights'){
    if(req.method!=='GET'&&req.method!=='POST')return res.status(405).json({message:'Method not allowed.'});
    const token=process.env.GITHUB_TOKEN;
    const repoName=process.env.GITHUB_REPO||'terajuciptabina-eng/terajuciptabina';
    if(!token)return res.status(500).json({ok:false,message:'GitHub data source is not configured.'});
    const path='data/analytics/arqenvo-visitors.json';
    const headers={Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'};
    try{
      const analyticsBranch='arqenvo-visitor-analytics';
      const read=await fetch(`https://api.github.com/repos/${repoName}/contents/${path}?ref=${analyticsBranch}`,{headers,cache:'no-store'});
      const raw=await read.text();
      let file=null;try{file=raw?JSON.parse(raw):null}catch{}
      if(!read.ok&&read.status!==404){
        console.error('visitor stats read failed',read.status,raw);
        return res.status(502).json({ok:false,message:`GitHub read failed (${read.status}). Check GITHUB_TOKEN permissions and GITHUB_REPO.`});
      }
      let stats={totalVisitors:0,daily:{}};
      if(read.ok&&file?.content){
        let decoded=Buffer.from(file.content,'base64').toString('utf8').trim();
        const jsonEnd=decoded.lastIndexOf('}');
        if(jsonEnd>=0)decoded=decoded.slice(0,jsonEnd+1);
        try{stats=JSON.parse(decoded)}catch(error){
          console.error('visitor stats JSON invalid',error);
          return res.status(500).json({ok:false,message:'Visitor stats JSON is invalid; refusing to display false zero counts.'});
        }
      }
      if(!stats||typeof stats!=='object'||Array.isArray(stats))return res.status(500).json({ok:false,message:'Visitor stats file has an invalid format.'});
      if(!stats.daily||typeof stats.daily!=='object'||Array.isArray(stats.daily))stats.daily={};
      if(!stats.locations||typeof stats.locations!=='object'||Array.isArray(stats.locations))stats.locations={};
      const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kuala_Lumpur',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
      if(req.method==='POST'){
        stats.totalVisitors=Math.max(0,Number(stats.totalVisitors)||0)+1;
        stats.daily[today]=Math.max(0,Number(stats.daily[today])||0)+1;
        // Vercel supplies coarse IP geolocation headers. Never persist the IP address.
        const cleanLocation=value=>{try{return decodeURIComponent(String(value||'').replace(/\+/g,' ')).replace(/[<>\r\n]/g,'').trim().slice(0,80)}catch{return ''}};
        const country=cleanLocation(req.headers['x-vercel-ip-country'])||'Unknown';
        const region=cleanLocation(req.headers['x-vercel-ip-country-region']);
        const city=cleanLocation(req.headers['x-vercel-ip-city']);
        const locationLabel=[city,region,country].filter(Boolean).join(', ')||'Unknown';
        stats.locations[locationLabel]=Math.max(0,Number(stats.locations[locationLabel])||0)+1;
        const payload={message:'Record Arqenvo visitor '+today,branch:analyticsBranch,content:Buffer.from(JSON.stringify(stats,null,2),'utf8').toString('base64')};
        if(read.ok&&file?.sha)payload.sha=file.sha;
        const saved=await fetch(`https://api.github.com/repos/${repoName}/contents/${path}`,{method:'PUT',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(payload)});
        if(!saved.ok){const detail=await saved.text();console.error('visitor stats save failed',saved.status,detail);return res.status(502).json({ok:false,message:`GitHub save failed (${saved.status}); visitor count was not confirmed saved.`});}
      }
      const dailyVisitors=Number(stats.daily[today])||0;
      return res.status(200).json({ok:true,totalVisitors:Math.max(0,Number(stats.totalVisitors)||0),todayVisitors:dailyVisitors,daily:stats.daily,locations:stats.locations,generatedAt:new Date().toISOString(),timezone:'Asia/Kuala_Lumpur'});
    }catch(error){console.error('Arqenvo visitor insights error:',error);return res.status(500).json({ok:false,message:'Unable to load visitor insights.'});}
  }
  if(String(req.query?.public||'')==='investor-insights'){
    const token=process.env.GITHUB_TOKEN;
    const repoName=process.env.GITHUB_REPO||'terajuciptabina-eng/terajuciptabina';
    if(!token)return res.status(500).json({message:'GitHub data source is not configured.'});
    const publicHeaders={Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'};
    async function publicGithub(path){
      const response=await fetch(`https://api.github.com/repos/${repoName}/contents/${path}`,{headers:publicHeaders});
      const text=await response.text();
      let data=null;try{data=text?JSON.parse(text):null}catch{data=null}
      return{response,data};
    }
    try{
      const [homeowners,contractors]=await Promise.all([
        publicGithub('data/users/homeowners'),
        publicGithub('data/users/contractors')
      ]);
      const countJsonFiles=result=>!result.response.ok||!Array.isArray(result.data)?0:result.data.filter(item=>item&&item.type==='file'&&String(item.name||'').endsWith('.json')).length;
      const homeownerCount=countJsonFiles(homeowners);
      const contractorCount=countJsonFiles(contractors);
      return res.status(200).json({
        ok:true,
        source:'Admin Database',
        registeredAccounts:homeownerCount+contractorCount,
        homeowners:homeownerCount,
        contractors:contractorCount,
        generatedAt:new Date().toISOString()
      });
    }catch(error){
      console.error('public investor insights error:',error);
      return res.status(500).json({message:'Unable to load investor insights.'});
    }
  }

  const username=String(process.env.ADMIN_USERNAME||'admin').trim();
  const password=String(process.env.ADMIN_PASSWORD||process.env.ADMIN_KEY||'').trim();
  const suppliedUser=String(req.headers['x-admin-username']||'').trim();
  const suppliedPass=String(req.headers['x-admin-password']||req.headers['x-admin-key']||'').trim();
  if(!password||suppliedPass!==password||(suppliedUser&&suppliedUser!==username))return res.status(401).json({message:'Unauthorized.'});
  if(String(req.query?.['permanent-account-delete']||'')==='1'){
    if(req.method!=='DELETE')return res.status(405).json({ok:false,message:'DELETE method required.'});
    const bridgeSecret=process.env.TERAJU_AUTH_PROXY_SECRET;
    if(!bridgeSecret)return res.status(503).json({ok:false,message:'Auth bridge is not configured.'});
    const body=typeof req.body==='string'?JSON.parse(req.body||'{}'):(req.body||{});
    const role=String(body.role||'').toLowerCase(),id=String(body.id||'').trim();
    if(!['homeowner','contractor'].includes(role)||!id)return res.status(400).json({ok:false,message:'Valid account ID and role are required.'});
    try{
      const upstream=await fetch('https://auth.hellogomogie.com/admin/accounts/delete',{method:'DELETE',headers:{'X-Teraju-Admin-Bridge':bridgeSecret,'Content-Type':'application/json'},body:JSON.stringify({id,role}),cache:'no-store'});
      const raw=await upstream.text();let payload;try{payload=raw?JSON.parse(raw):{}}catch{payload={message:'Invalid response from auth service.'}}
      if(!upstream.ok)return res.status(upstream.status).json(payload);
      const folder=role==='homeowner'?'homeowners':'contractors';
      const path=`data/users/${folder}/${encodeURIComponent(id)}.json`;
      const existing=await github(path);
      if(existing.response.ok){
        const deleted=await github(path,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:`Permanently delete ${role} account ${id} from admin database`,sha:existing.data.sha})});
        if(!deleted.response.ok)return res.status(502).json({ok:false,id,role,d1Deleted:true,message:'Authentication account and sessions deleted, but the GitHub account record could not be deleted. Retry this delete to finish.'});
      }else if(existing.response.status!==404){
        return res.status(502).json({ok:false,id,role,d1Deleted:true,message:'Authentication account deleted, but GitHub deletion status could not be verified. Retry this delete.'});
      }
      return res.status(200).json({ok:true,id,role,permanent:true,message:'Account and linked authentication data permanently deleted.'});
    }catch(error){console.error('Permanent account deletion failed:',error);return res.status(502).json({ok:false,message:'Unable to complete permanent account deletion. Retry safely.'});}
  }
  if(String(req.query?.['legacy-migration']||'')==='1'){
    const action=String(req.query?.action||'status');
    const allowed=(action==='status'&&req.method==='GET')||((action==='settings'||action==='notify')&&req.method==='POST');
    if(!allowed)return res.status(405).json({message:'Unsupported legacy migration action.'});
    const bridgeSecret=process.env.TERAJU_AUTH_PROXY_SECRET;
    if(!bridgeSecret)return res.status(503).json({ok:false,message:'The existing Auth Proxy secret is not configured on the API server.'});
    try{
      const body=typeof req.body==='string'?JSON.parse(req.body||'{}'):(req.body||{});
      const upstream=await fetch('https://auth.hellogomogie.com/admin/legacy/'+action,{method:req.method,headers:{'X-Teraju-Admin-Bridge':bridgeSecret,'Content-Type':'application/json'},body:req.method==='POST'?JSON.stringify(body):undefined,cache:'no-store'});
      const raw=await upstream.text();let payload;try{payload=raw?JSON.parse(raw):{}}catch{payload={message:'Invalid response from auth service.'}}
      return res.status(upstream.status).json(payload);
    }catch(error){console.error('Legacy migration admin bridge failed:',error);return res.status(502).json({ok:false,message:'Unable to reach the authentication service.'});}
  }
  const token=process.env.GITHUB_TOKEN,repo=process.env.GITHUB_REPO||'terajuciptabina-eng/terajuciptabina';
  if(!token)return res.status(500).json({message:'GitHub auth storage is not configured.'});
  const headers={Authorization:`Bearer ${token}`,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'};
  async function github(path,options={}){const response=await fetch(`https://api.github.com/repos/${repo}/contents/${path}`,{...options,headers:{...headers,...(options.headers||{})}});const text=await response.text();let data=null;try{data=text?JSON.parse(text):null}catch{data=text}return{response,data}}
  async function readJson(path){
  const result=await github(path);
  if(!result.response.ok)return null;
  let content=result.data?.content?Buffer.from(result.data.content,'base64').toString('utf8'):'';
  if(!content){
    const raw=await github(path,{headers:{Accept:'application/vnd.github.raw+json'}});
    if(raw.response.ok)content=typeof raw.data==='string'?raw.data:'';
  }
  try{return JSON.parse(content)}catch{return null}
}
  const DIAL_CODES={MY:'60',SG:'65',ID:'62',TH:'66',PH:'63',VN:'84',BN:'673'};
  function phoneMatchesCountry(value,country){const raw=String(value||'').trim();if(!raw)return true;const digits=raw.replace(/\D/g,'');const dial=DIAL_CODES[country];if(!dial)return false;const normalized=raw.startsWith('+')?digits:(digits.startsWith(dial)?digits:dial+digits.replace(/^0+/,''));if(!normalized.startsWith(dial)||normalized.length-dial.length<7||normalized.length-dial.length>12)return false;return !/^(\d)\1+$/.test(normalized.slice(dial.length));}
  async function findUser(role,id){const folder=role==='homeowner'?'homeowners':'contractors';const listing=await github(`data/users/${folder}`);if(!listing.response.ok||!Array.isArray(listing.data))return{error:'Database folder not found.'};for(const item of listing.data.filter(x=>x.type==='file'&&x.name.endsWith('.json'))){const record=await readJson(`data/users/${folder}/${item.name}`);const recordId=String(record?.homeownerId||record?.contractorId||'').trim();if(recordId===id)return{folder,item,record}}return{error:'User not found.'}}
  try{
    if(String(req.query?.['development-log']||'')==='1'){
      const logPath='data/development-log.json';
      async function readDevelopmentLog(){
        const result=await github(logPath);
        if(!result.response.ok)return{items:[],sha:null};
        let content=result.data?.content?Buffer.from(result.data.content,'base64').toString('utf8'):'';
        if(!content){
          const raw=await github(logPath,{headers:{Accept:'application/vnd.github.raw+json'}});
          if(raw.response.ok)content=typeof raw.data==='string'?raw.data:'';
        }
        try{
          const parsed=JSON.parse(content);
          return{items:Array.isArray(parsed)?parsed:[],sha:result.data?.sha||null};
        }catch{return{items:[],sha:result.data?.sha||null}}
      }
      async function writeDevelopmentLog(items,sha,message){
        const body={message,content:Buffer.from(JSON.stringify(items,null,2)+'\n','utf8').toString('base64')};
        if(sha)body.sha=sha;
        const result=await github(logPath,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
        if(!result.response.ok)throw new Error(result.data?.message||'Unable to save development log.');
        return result.data;
      }
      const store=await readDevelopmentLog();
      if(req.method==='GET'){
        const status=String(req.query?.status||'').trim().toLowerCase();
        const module=String(req.query?.module||'').trim().toLowerCase();
        const search=String(req.query?.q||'').trim().toLowerCase();
        const items=store.items
          .filter(item=>(!status||String(item.status||'').toLowerCase()===status)
            &&(!module||String(item.module||'').toLowerCase()===module)
            &&(!search||JSON.stringify(item).toLowerCase().includes(search)))
          .sort((a,b)=>String(b.updatedAt||b.date||'').localeCompare(String(a.updatedAt||a.date||'')));
        return res.status(200).json({ok:true,items,generatedAt:new Date().toISOString()});
      }
      const body=typeof req.body==='string'?JSON.parse(req.body||'{}'):(req.body||{});
      if(req.method==='POST'){
        const title=String(body.title||'').trim();
        const summary=String(body.summary||'').trim();
        if(!title||!summary)return res.status(400).json({message:'Title and summary are required.'});
        const now=new Date().toISOString();
        const item={
          id:String(body.id||`DEV-${Date.now().toString(36).toUpperCase()}`).trim(),
          date:String(body.date||now.slice(0,10)).trim(),
          title,
          module:String(body.module||'General').trim(),
          status:String(body.status||'In Progress').trim(),
          summary,
          details:String(body.details||'').trim(),
          commit:String(body.commit||'').trim(),
          updatedAt:now
        };
        const index=store.items.findIndex(x=>String(x.id)===item.id);
        if(index>=0)store.items[index]=item;else store.items.unshift(item);
        const saved=await writeDevelopmentLog(store.items,store.sha,`${index>=0?'Update':'Add'} development log: ${title}`);
        return res.status(200).json({ok:true,item,commitSha:saved?.commit?.sha||null});
      }
      if(req.method==='DELETE'){
        const id=String(body.id||'').trim();
        if(!id)return res.status(400).json({message:'Development log ID is required.'});
        const next=store.items.filter(x=>String(x.id)!==id);
        if(next.length===store.items.length)return res.status(404).json({message:'Development log not found.'});
        const saved=await writeDevelopmentLog(next,store.sha,`Delete development log ${id}`);
        return res.status(200).json({ok:true,id,commitSha:saved?.commit?.sha||null});
      }
    }
    if(req.method==='POST'&&String(req.query?.['normalize-unverified-country']||'')==='1'){
      const results={updated:0,alreadyMalaysia:0,validOtherCountry:0,failed:0};
      for(const role of ['homeowner','contractor']){
        const folder=role==='homeowner'?'homeowners':'contractors';
        const listing=await github(`data/users/${folder}`);
        if(!listing.response.ok||!Array.isArray(listing.data))throw new Error(`Unable to list ${role} accounts.`);
        for(const item of listing.data.filter(x=>x&&x.type==='file'&&String(x.name||'').endsWith('.json'))){
          const path=`data/users/${folder}/${item.name}`;
          const record=await readJson(path);
          if(!record){results.failed++;continue;}
          const raw=String(record.country??'').trim().toUpperCase();
          if(raw==='MY'){results.alreadyMalaysia++;continue;}
          if(raw&& !['UNVERIFIED','UNKNOWN','N/A','NA'].includes(raw)){results.validOtherCountry++;continue;}
          record.country='MY';record.updatedAt=new Date().toISOString();
          const saved=await github(path,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:`Normalize unverified country to Malaysia for ${role} account ${record.homeownerId||record.contractorId||item.name}`,content:Buffer.from(JSON.stringify(record,null,2)+'\n','utf8').toString('base64'),sha:item.sha})});
          if(!saved.response.ok){results.failed++;continue;}
          results.updated++;
        }
      }
      return res.status(200).json({ok:true,message:'Unverified country records normalized to Malaysia.',...results,generatedAt:new Date().toISOString()});
    }
    const roleFilter=String(req.query?.role||'').toLowerCase(),q=String(req.query?.q||'').trim().toLowerCase(),includeRecords=String(req.query?.records||'')==='1',detailId=String(req.query?.id||'').trim();
    const roles=roleFilter==='homeowner'||roleFilter==='contractor'?[roleFilter]:['homeowner','contractor'];
    if(detailId){
      const detailRoles=roleFilter==='homeowner'||roleFilter==='contractor'?[roleFilter]:['homeowner','contractor'];
      for(const detailRole of detailRoles){
        const found=await findUser(detailRole,detailId);
        if(!found.error){
          const profile=found.record.profile&&typeof found.record.profile==='object'?{...found.record.profile}: {};
          return res.status(200).json({ok:true,account:{id:detailId,role:detailRole,country:found.record.country||'MY',profile,createdAt:found.record.createdAt||'',updatedAt:found.record.updatedAt||'',state:found.record.state||'active'}});
        }
      }
      return res.status(404).json({message:'User not found.'});
    }
    if(req.method==='PUT'){const body=typeof req.body==='string'?JSON.parse(req.body||'{}'):(req.body||{});const role=String(body.role||'').toLowerCase(),id=String(body.id||'').trim();if(!['homeowner','contractor'].includes(role)||!id)return res.status(400).json({message:'Valid role and account ID are required.'});const found=await findUser(role,id);if(found.error)return res.status(404).json({message:found.error});const profile=found.record.profile&&typeof found.record.profile==='object'?found.record.profile:{};const incoming=body.profile&&typeof body.profile==='object'?body.profile:{};const requestedCountry=String(body.country||found.record.country||'MY').trim().toUpperCase();if(!['MY','SG','ID','TH','PH','VN','BN'].includes(requestedCountry))return res.status(400).json({message:'Select a supported account country before saving.'});if(!phoneMatchesCountry(body.profile?.phone??found.record.profile?.phone,requestedCountry))return res.status(400).json({message:'The account phone number does not match the selected country. Update the phone number or select the verified country before saving.'});
      const nextProfile={...profile,...incoming,name:String(incoming.name??profile.name??'').trim(),email:String(incoming.email??profile.email??'').trim(),phone:String(incoming.phone??profile.phone??'').trim()};if(!nextProfile.name)return res.status(400).json({message:'Profile name is required.'});found.record.profile=nextProfile;found.record.country=requestedCountry;found.record.updatedAt=new Date().toISOString();const result=await github(`data/users/${found.folder}/${found.item.name}`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:`Update ${role} profile ${id} from admin`,content:Buffer.from(JSON.stringify(found.record,null,2)+'\n','utf8').toString('base64'),sha:found.item.sha})});if(!result.response.ok)return res.status(result.response.status).json({message:result.data?.message||'Unable to update profile.'});return res.status(200).json({ok:true,id,role,profile:nextProfile,updatedAt:found.record.updatedAt,message:'Profile updated.'})}
    if(req.method==='DELETE'){const body=typeof req.body==='string'?JSON.parse(req.body||'{}'):(req.body||{});const role=String(body.role||'').toLowerCase(),id=String(body.id||'').trim();if(!['homeowner','contractor'].includes(role)||!id)return res.status(400).json({message:'Valid role and account ID are required.'});const found=await findUser(role,id);if(found.error)return res.status(404).json({message:found.error});const result=await github(`data/users/${found.folder}/${found.item.name}`,{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:`Delete ${role} ${id} from admin database`,sha:found.item.sha})});if(!result.response.ok)return res.status(result.response.status).json({message:result.data?.message||'Unable to delete user.'});return res.status(200).json({ok:true,id,role,message:'User deleted.'})}
    const accountFolders=await Promise.all(roles.map(async role=>({role,folder:role==='homeowner'?'homeowners':'contractors',listing:await github(`data/users/${role==='homeowner'?'homeowners':'contractors'}`)})));
    const failedFolder=accountFolders.find(x=>!x.listing.response.ok||!Array.isArray(x.listing.data));
    if(failedFolder)return res.status(502).json({message:`Unable to load the ${failedFolder.role} account index from GitHub.`,upstreamStatus:failedFolder.listing.response.status});
    const work=accountFolders.flatMap(({role,folder,listing})=>listing.data.filter(item=>item&&item.type==='file'&&String(item.name||'').endsWith('.json')).map(item=>({role,folder,item})));
    const accounts=new Array(work.length);
    let nextIndex=0;
    async function accountWorker(){
      while(true){
        const index=nextIndex++;
        if(index>=work.length)return;
        const {role,folder,item}=work[index];
        const record=await readJson(`data/users/${folder}/${item.name}`);
        if(!record){accounts[index]=null;continue}
        const build=Array.isArray(record?.plannerRecords?.build)?record.plannerRecords.build:[];
        const renovation=Array.isArray(record?.plannerRecords?.renovation)?record.plannerRecords.renovation:[];
        const estimateNumbers=[...build,...renovation].map(q=>{const raw=String(q?.estimateNumber||'').trim();const match=raw.match(/^(EST-(?:BLD|REN)-\d{3})(?:-([SD]))?$/i);if(!match)return raw;const suffix=String(match[2]||'').toUpperCase()||(String(q?.quotationType||'').toLowerCase()==='detail'?'D':'S');return match[1]+'-'+suffix;}).filter(Boolean);
        const summary={role:record?.role||role,id:record?.homeownerId||record?.contractorId||'',country:record?.country||'MY',name:record?.profile?.name||'',email:record?.profile?.email||'',phone:record?.profile?.phone||'',state:record?.state||'',quotationRunningNumber:record?.quotationRunningNumber||0,buildCount:build.length,renovationCount:renovation.length,estimateNumbers,updatedAt:record?.updatedAt||'',createdAt:record?.createdAt||''};
        if(q&&![summary.id,summary.name,summary.email,summary.phone].some(v=>String(v).toLowerCase().includes(q))){accounts[index]=null;continue}
        accounts[index]=includeRecords?{...summary,plannerRecords:record.plannerRecords||{build:[],renovation:[]}}:summary;
      }
    }
    await Promise.all(Array.from({length:Math.min(8,work.length)},()=>accountWorker()));
    const validAccounts=accounts.filter(Boolean);
    validAccounts.sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
    const quotationCount=validAccounts.reduce((sum,a)=>sum+(Number(a.buildCount)||0)+(Number(a.renovationCount)||0),0);
    return res.status(200).json({repo,generatedAt:new Date().toISOString(),counts:{accounts:validAccounts.length,quotations:quotationCount},accounts:validAccounts})
  }catch(error){console.error('admin database error:',error);return res.status(500).json({message:'Unable to inspect database.'})}
}