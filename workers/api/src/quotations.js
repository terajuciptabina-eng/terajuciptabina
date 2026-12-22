// Vercel deployment trigger: keep source behavior unchanged.
async function handler(req, res, env) {
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (!['GET', 'POST', 'PUT', 'DELETE'].includes(req.method)) return res.status(405).json({ message: 'Method not allowed' });
  if (!env.AUTH_PROXY_SECRET || req.headers['x-teraju-auth-proxy-secret'] !== env.AUTH_PROXY_SECRET) return res.status(401).json({ message: 'Authenticated gateway required.' });
  const proxyRole = String(req.headers['x-teraju-account-role'] || '').toLowerCase();
  const proxyId = String(req.headers['x-teraju-account-id'] || '').trim().toUpperCase();
  if (!['homeowner','contractor'].includes(proxyRole) || !proxyId) return res.status(401).json({ message: 'Authenticated account context required.' });
  const repo = 'terajuciptabina-eng/terajuciptabina';
  const headers = {};
  const validRole = role => role === 'homeowner' || role === 'contractor';
  const validPlanner = type => type === 'build' || type === 'renovation';
  const MARKET_META={MY:{name:'Malaysia',currency:'MYR',symbol:'RM',locale:'en-MY'},SG:{name:'Singapore',currency:'SGD',symbol:'S$',locale:'en-SG'},ID:{name:'Indonesia',currency:'IDR',symbol:'Rp',locale:'id-ID'},TH:{name:'Thailand',currency:'THB',symbol:'฿',locale:'th-TH'},PH:{name:'Philippines',currency:'PHP',symbol:'₱',locale:'en-PH'},VN:{name:'Vietnam',currency:'VND',symbol:'₫',locale:'vi-VN'},BN:{name:'Brunei',currency:'BND',symbol:'B$',locale:'en-BN'}};
  function quotationCountries(q){return [q?.countryCode,q?.plannerState?.projectCountry?.countryCode,q?.plannerState?.countryCode,q?.projectCountry?.countryCode].map(v=>String(v||'').trim().toUpperCase()).filter(Boolean)}
  function quotationCurrencies(q){return [q?.currency,q?.plannerState?.projectCountry?.currency,q?.projectCountry?.currency].map(v=>String(v||'').trim().toUpperCase()).filter(Boolean)}
  function quotationSymbols(q){return [q?.currencySymbol,q?.plannerState?.projectCountry?.symbol,q?.projectCountry?.symbol].map(v=>String(v||'').trim()).filter(Boolean)}
  function quotationCountry(q){const values=quotationCountries(q);if(values.some(code=>!MARKET_META[code]))return 'UNSUPPORTED';if(values.some(code=>code!==values[0]))return 'CONFLICT';return values[0]||'MY'}
  function quotationCurrency(q){const values=quotationCurrencies(q);if(values.some(code=>code!==values[0]))return 'CONFLICT';return values[0]||'MYR'}
  function matchesAccountMarket(q,accountCountry){const countries=quotationCountries(q),currencies=quotationCurrencies(q),symbols=quotationSymbols(q);const consistent=countries.every(code=>MARKET_META[code]&&code===accountCountry)&&currencies.every(code=>code===MARKET_META[accountCountry]?.currency)&&symbols.every(symbol=>symbol===MARKET_META[accountCountry]?.symbol);return consistent&&(accountCountry==='MY'||(countries.length>0&&currencies.length>0))}
  const folder = role => role === 'homeowner' ? 'homeowners' : 'contractors';
  const idKey = role => role === 'homeowner' ? 'homeownerId' : 'contractorId';
  const pathFor = (role, id) => `data/users/${folder(role)}/${encodeURIComponent(id)}.json`;
  const fakeResponse = status => ({ status, ok: status >= 200 && status < 300 });
  async function accountForPath(path) {
    const parts = String(path || '').split('/');
    if (parts.length !== 4 || parts[0] !== 'data' || parts[1] !== 'users') return { role: '', id: '', account: null };
    const role = parts[2] === 'homeowners' ? 'homeowner' : parts[2] === 'contractors' ? 'contractor' : '';
    const id = decodeURIComponent(parts[3].replace(/\\.json$/i, '')).trim().toUpperCase();
    if (!validRole(role) || !id) return { role, id, account: null };
    const account = await env.DB.prepare("SELECT id, legacy_account_id, role, full_name, email, country, profile_json, updated_at FROM tw_accounts WHERE (id=? OR legacy_account_id=?) AND role=? LIMIT 1").bind(id,id,role).first();
    return { role, id, account };
  }
  async function loadD1Record(account) {
    if (!account) return null;
    const result = await env.DB.prepare("SELECT chunk_index,chunk_count,payload FROM tw_legacy_record_chunks WHERE account_id=? ORDER BY chunk_index").bind(account.id).all();
    const rows = result?.results || [];
    if (!rows.length) return null;
    const count = Number(rows[0].chunk_count);
    if (!Number.isInteger(count) || count < 1 || rows.length !== count || rows.some((row,index)=>Number(row.chunk_index)!==index||Number(row.chunk_count)!==count)) {
      throw new Error("Account record chunks are incomplete.");
    }
    const raw = rows.map(row=>row.payload).join('');
    const record = JSON.parse(raw);
    if (record.role !== account.role || String(record[idKey(account.role)]||'').toUpperCase() !== String(account.legacy_account_id||account.id).toUpperCase()) {
      throw new Error("Account record identity does not match.");
    }
    return record;
  }
  function serializeRecord(record) { return JSON.stringify(record, null, 2) + '\\n'; }
  async function recordSha(value) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(digest)).map(byte=>byte.toString(16).padStart(2,'0')).join('');
  }
  async function saveD1Record(account, record) {
    const serialized = serializeRecord(record);
    const chars = Array.from(serialized);
    const chunks = [];
    for (let offset=0; offset<chars.length; offset+=120000) chunks.push(chars.slice(offset,offset+120000).join(''));
    if (!chunks.length) chunks.push('');
    const statements = [
      env.DB.prepare("DELETE FROM tw_legacy_record_chunks WHERE account_id=?").bind(account.id),
      ...chunks.map((payload,index)=>env.DB.prepare("INSERT INTO tw_legacy_record_chunks(account_id,chunk_index,chunk_count,payload) VALUES(?,?,?,?)").bind(account.id,index,chunks.length,payload)),
      env.DB.prepare("UPDATE tw_accounts SET profile_json=?,country=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(JSON.stringify(record.profile||{}),String(record.country||account.country||'MY'),account.id)
    ];
    await env.DB.batch(statements);
    return await recordSha(serialized);
  }
  async function github(path, options = {}) {
    const target = await accountForPath(path);
    if (!target.account) return { response: fakeResponse(404), data: null };
    if (options.method === 'PUT') {
      let body;
      try { body = JSON.parse(options.body || '{}'); } catch { return { response: fakeResponse(400), data: null }; }
      let existing;
      try { existing = await loadD1Record(target.account); } catch { return { response: fakeResponse(409), data: null }; }
      if (!existing) return { response: fakeResponse(404), data: null };
      const currentSha = await recordSha(serializeRecord(existing));
      if (body.sha && body.sha !== currentSha) return { response: fakeResponse(409), data: null };
      let nextRecord;
      try { nextRecord = JSON.parse(Buffer.from(String(body.content||''),'base64').toString('utf8')); }
      catch { return { response: fakeResponse(400), data: null }; }
      const newSha = await saveD1Record(target.account,nextRecord);
      return { response: fakeResponse(200), data: { sha: newSha } };
    }
    if (options.method === 'DELETE') {
      await env.DB.prepare("DELETE FROM tw_legacy_record_chunks WHERE account_id=?").bind(target.account.id).run();
      return { response: fakeResponse(200), data: { success: true } };
    }
    let record;
    try { record = await loadD1Record(target.account); } catch { return { response: fakeResponse(409), data: null }; }
    if (!record) return { response: fakeResponse(404), data: null };
    const serialized = serializeRecord(record);
    const sha = await recordSha(serialized);
    return { response: fakeResponse(200), data: { sha, content: Buffer.from(serialized,'utf8').toString('base64'), encoding: 'base64' } };
  }
  async function githubRaw(path) {
    const result = await github(path);
    if (!result.response.ok) return { response: result.response, text: '' };
    return { response: result.response, text: Buffer.from(result.data.content,'base64').toString('utf8') };
  }
  async function readRecord(role, id) {
    const path = pathFor(role, id);
    const result = await github(path);
    if (result.response.status === 404) return { record: null, sha: null, status: 404 };
    if (!result.response.ok) return { record: null, sha: null, status: 502 };
    const sha = result.data?.sha || null;
    if (result.data?.content && result.data?.encoding === 'base64') {
      return { record: JSON.parse(Buffer.from(result.data.content, 'base64').toString('utf8')), sha, status: 200 };
    }
    // GitHub returns an empty content field with encoding `none` for files
    // between 1 MB and 100 MB. Read the same blob through the raw media type
    // instead of attempting JSON.parse(''), which previously produced the
    // generic quotation-processing error.
    const raw = await githubRaw(path);
    if (!raw.response.ok || !raw.text.trim()) return { record: null, sha, status: 502 };
    return { record: JSON.parse(raw.text), sha, status: 200 };
  }
  function quotationType(value) { return String(value || '').toLowerCase() === 'detail' ? 'detail' : 'simple'; }
  function plannerList(record, type) { return Array.isArray(record?.plannerRecords?.[type]) ? record.plannerRecords[type] : []; }
  function baseSequence(value) { const match = String(value || '').trim().match(/^Q(\d+)(?:S|D)?$/i); return match ? Number(match[1]) || 0 : 0; }
  function estimateSequence(value) { const match = String(value || '').trim().match(/^EST-(?:BLD|REN)-(\d+)(?:-[SD])?$/i); return match ? Number(match[1]) || 0 : 0; }
  function estimateBase(value) { return estimateSequence(value); }
  function revisionCode(value) { const n = Number(value); return `R${String(Number.isFinite(n) && n >= 0 ? n : 0).padStart(2, '0')}`; }
  function canonicalEstimateNumber(value, plannerType, type) {
    const base = estimateBase(value);
    return base ? displayEstimateNumber(base, plannerType, type) : '';
  }
  function revisionComparable(value, plannerType) {
    const copy = JSON.parse(JSON.stringify(value || {}));

    // Revision tracks substantive Cost Estimate content, not workflow/presentation metadata.
    // Simple vs Detail is only a presentation mode of the same estimate/project.
    delete copy.updatedAt;
    delete copy.createdAt;
    delete copy.quotationId;
    delete copy.revision;
    delete copy.revisionHistory;
    delete copy.quotationType;

    const type = quotationType(copy.plannerState?.quotationType);
    if (copy.estimateNumber) copy.estimateNumber = canonicalEstimateNumber(copy.estimateNumber, plannerType, type);

    if (copy.plannerState && typeof copy.plannerState === 'object') {
      delete copy.plannerState.quotationId;
      delete copy.plannerState.quotationType;
      delete copy.plannerState.rateSnapshotAt;
      delete copy.plannerState.constructionBudgetGenerated;
      if (copy.plannerState.estimateNumber) copy.plannerState.estimateNumber = canonicalEstimateNumber(copy.plannerState.estimateNumber, plannerType, type);
    }

    return JSON.stringify(copy);
  }
  function buildRevisionSnapshot(value, revision) {
    const snapshot = JSON.parse(JSON.stringify(value || {}));
    delete snapshot.revisionHistory;
    snapshot.revision = { current: revision, history: [] };
    return snapshot;
  }
  function nextBaseNumber(record, plannerType) { const all = plannerList(record, plannerType); const stored = Number(record?.quotationRunningNumber?.[plannerType]); const highest = all.reduce((max, q) => Math.max(max, baseSequence(q?.quotationNumber)), 0); const plannerStored = Number.isFinite(stored) && stored > 0 ? stored : 0; const baseline = Math.max(highest, plannerStored, highest === 0 ? all.length : 0); return Math.max(1, baseline + 1); }
  function nextEstimateNumber(record, plannerType) { const all = plannerList(record, plannerType); const stored = Number(record?.estimateRunningNumber?.[plannerType]); const highest = all.reduce((max, q) => Math.max(max, estimateSequence(q?.estimateNumber)), 0); return Math.max(1, Math.max(highest, Number.isFinite(stored) && stored > 0 ? stored : 0) + 1); }
  function findProjectQuotations(record, plannerType, projectId) { if (!projectId) return []; return plannerList(record, plannerType).filter(q => String(q?.projectId || q?.plannerState?.projectId || '') === String(projectId)); }
  function projectIdentity(record) { const state = record?.plannerState || {}; return { customer: String(record?.client?.name || state.customerName || '').trim().toLowerCase(), location: String(record?.project?.location || state.projectLocation || '').trim().toLowerCase(), area: Number(record?.project?.builtUpArea ?? state.builtUpArea ?? 0) || 0 }; }
  function sameProjectIdentity(a, b) { const x = projectIdentity(a), y = projectIdentity(b); return (!x.customer || !y.customer || x.customer === y.customer) && (!x.location || !y.location || x.location === y.location) && (!x.area || !y.area || x.area === y.area); }
  function displayQuotationNumber(baseNumber) { return `Q${String(baseNumber).padStart(3, '0')}`; }
  function displayEstimateNumber(number, plannerType, type) { const suffix = quotationType(type) === 'detail' ? 'D' : 'S'; return `EST-${plannerType === 'renovation' ? 'REN' : 'BLD'}-${String(Math.max(1, number)).padStart(3, '0')}-${suffix}`; }
  try {
    const source = req.method === 'GET' ? req.query : (req.body || {}); const role = String(source?.role || '').toLowerCase(); const id = String(source?.id || '').trim().toUpperCase(); const plannerType = String(source?.plannerType || 'build').toLowerCase(); if (role !== proxyRole || id !== proxyId) return res.status(403).json({ message: 'Account ownership check failed.' });
    if (!validRole(role) || !id || !validPlanner(plannerType)) return res.status(400).json({ message: 'Invalid role, id or planner type.' });
    const current = await readRecord(role, id); if (!current.record) return res.status(current.status === 404 ? 404 : 502).json({ message: current.status === 404 ? 'Account not found.' : 'Unable to read account record.' });
    if (req.method === 'GET') {
      const accountCountry=String(current.record.country||'MY').trim().toUpperCase();
      if(!MARKET_META[accountCountry])return res.status(409).json({message:'Account country is not verified. Set the registered country in Admin before accessing Cost Estimates.'});
      const all=plannerList(current.record,plannerType);
      const safe=all.filter(q=>matchesAccountMarket(q,accountCountry));
      const excludedMarketRecordCount=all.length-safe.length;
      const seenEstimateTypes = new Set();
      const quotations = safe.map(q => { const copy = JSON.parse(JSON.stringify(q || {})); copy.countryCode=accountCountry;copy.currency=MARKET_META[accountCountry].currency;copy.currencySymbol=MARKET_META[accountCountry].symbol;copy.plannerState={...(copy.plannerState||{}),countryCode:accountCountry,projectCountry:{...(copy.plannerState?.projectCountry||{}),...MARKET_META[accountCountry],countryCode:accountCountry}}; const type = quotationType(copy.quotationType || copy.plannerState?.quotationType); if (copy.estimateNumber) copy.estimateNumber = canonicalEstimateNumber(copy.estimateNumber, plannerType, type); if (copy.plannerState && typeof copy.plannerState === 'object' && copy.plannerState.estimateNumber) copy.plannerState.estimateNumber = canonicalEstimateNumber(copy.plannerState.estimateNumber, plannerType, type); copy.quotationType = type; if (copy.plannerState && typeof copy.plannerState === 'object') copy.plannerState.quotationType = type; return copy; }).filter(q => { const key = String(q?.quotationId || '').trim(); if (!key || seenEstimateTypes.has(key)) return false; seenEstimateTypes.add(key); return true; });
      return res.status(200).json({ role, id, plannerType, country:accountCountry, excludedMarketRecordCount, quotations });
    }
    if (req.method === 'POST') {
      const action = String(source?.action || '').toLowerCase();
      if (action !== 'duplicate') return res.status(400).json({ message: 'Invalid quotation action.' });
      const sourceQuotationId = String(source?.quotationId || '').trim();
      if (!sourceQuotationId) return res.status(400).json({ message: 'Missing quotationId.' });
      const list = plannerList(current.record, plannerType);
      const sourceQuotation = list.find(q => q?.quotationId === sourceQuotationId);
      const duplicateAccountCountry=String(current.record.country||'MY').trim().toUpperCase();
      if(!MARKET_META[duplicateAccountCountry])return res.status(409).json({message:'Account country is not verified. Set the registered country in Admin before duplicating Cost Estimates.'});
      if (!sourceQuotation || !matchesAccountMarket(sourceQuotation,duplicateAccountCountry)) return res.status(404).json({ message: 'Cost estimate not found in this account market.' });
      const now = new Date().toISOString();
      const type = quotationType(sourceQuotation.quotationType);
      const baseNumber = nextBaseNumber(current.record, plannerType);
      const newProjectId = `${plannerType === 'renovation' ? 'PRJ-REN' : 'PRJ-BLD'}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
      const estimateBaseNumber = nextEstimateNumber(current.record, plannerType);
      const estimateNumber = displayEstimateNumber(estimateBaseNumber, plannerType, type);
      const newQuotationId = `QT-${plannerType === 'renovation' ? 'REN' : 'BLD'}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2,7).toUpperCase()}`;
      const duplicate = JSON.parse(JSON.stringify(sourceQuotation));
      const duplicateCountry=duplicateAccountCountry,duplicateMarket=MARKET_META[duplicateCountry];
      duplicate.countryCode=duplicateCountry;duplicate.currency=duplicateMarket.currency;duplicate.currencySymbol=duplicateMarket.symbol;
      duplicate.plannerState={...(duplicate.plannerState||{}),countryCode:duplicateCountry,projectCountry:{...(duplicate.plannerState?.projectCountry||{}),...duplicateMarket,countryCode:duplicateCountry}};
      duplicate.quotationId = newQuotationId;
      duplicate.projectId = newProjectId;
      duplicate.quotationNumber = displayQuotationNumber(baseNumber);
      duplicate.estimateNumber = estimateNumber;
      duplicate.createdAt = now;
      duplicate.updatedAt = now;
      duplicate.state = 'final';
      // A duplicate is a new estimate, not a copy of the source calculation snapshot.
      // Preserve planning inputs/customizations, but force a fresh TERAJU calculation
      // from the duplicated Room / Area state when the new estimate is opened/generated.
      duplicate.items = [];
      duplicate.sourceItems = [];
      duplicate.total = 0;
      duplicate.plannerState = {
        ...(duplicate.plannerState || {}),
        projectId: newProjectId,
        quotationId: newQuotationId,
        quotationType: type,
        constructionBudgetGenerated: false,
        projectState: '',
        rateSetId: '',
        rateSetName: ''
      };
      duplicate.project = { ...(duplicate.project || {}), location: '', state: '' };
      duplicate.revision = { current: 'R00', history: [] };
      delete duplicate.revisionHistory;
      list.unshift(duplicate);
      current.record.plannerRecords = current.record.plannerRecords || { build: [], renovation: [] };
      current.record.plannerRecords[plannerType] = list;
      current.record.quotationRunningNumber = current.record.quotationRunningNumber || {};
      current.record.quotationRunningNumber[plannerType] = baseNumber;
      current.record.estimateRunningNumber = current.record.estimateRunningNumber || {};
      current.record.estimateRunningNumber[plannerType] = estimateBaseNumber;
      current.record.updatedAt = now;
      const updated = await github(pathFor(role, id), { method: 'PUT', body: JSON.stringify({ message: `Duplicate ${plannerType} quotation ${sourceQuotation.quotationNumber} as ${duplicate.quotationNumber}`, content: Buffer.from(JSON.stringify(current.record, null, 2) + '\n').toString('base64'), sha: current.sha }) });
      if (!updated.response.ok) return res.status(502).json({ message: 'Unable to duplicate cost estimate.' });
      return res.status(200).json({ success: true, quotation: duplicate });
    }
    if (req.method === 'DELETE') { const quotationId = String(source?.quotationId || '').trim(); if (!quotationId) return res.status(400).json({ message: 'Missing quotationId.' }); const list = plannerList(current.record, plannerType); const existingIndex = list.findIndex(q => q?.quotationId === quotationId); if (existingIndex < 0) return res.status(404).json({ message: 'Cost estimate not found.' }); current.record.plannerRecords = current.record.plannerRecords || { build: [], renovation: [] }; current.record.plannerRecords[plannerType] = list.filter(q => q?.quotationId !== quotationId); current.record.updatedAt = new Date().toISOString(); const updated = await github(pathFor(role, id), { method: 'PUT', body: JSON.stringify({ message: `Delete ${plannerType} quotation ${quotationId}`, content: Buffer.from(JSON.stringify(current.record, null, 2) + '\n').toString('base64'), sha: current.sha }) }); if (!updated.response.ok) return res.status(502).json({ message: 'Unable to delete quotation.' }); return res.status(200).json({ success: true, quotationId }); }
    const quotation = source?.quotation; if (!quotation || typeof quotation !== 'object') return res.status(400).json({ message: 'Missing quotation record.' }); const quotationId = String(quotation.quotationId || '').trim(); if (!quotationId) return res.status(400).json({ message: 'Missing quotationId.' });
    const supportedCountries = new Set(['MY','SG','ID','TH','PH','VN','BN']);
    // Legacy accounts created before country registration are Malaysia accounts by policy.
    // New signups must persist an explicit country in api/auth.js; do not rewrite account files in bulk.
    const accountCountryCode = String(current.record.country || 'MY').trim().toUpperCase();
    if(!MARKET_META[accountCountryCode])return res.status(409).json({message:'Account country is not verified. Set the registered country in Admin before saving Cost Estimates.'});
    const incomingCountries=quotationCountries(quotation);
    const incomingCountryCode=incomingCountries[0]||accountCountryCode;
    const incomingCurrencies=quotationCurrencies(quotation);
    const incomingSymbols=quotationSymbols(quotation);
    const incomingState = String(quotation?.plannerState?.projectState || quotation?.project?.state || '').trim().toLowerCase();
    const market=MARKET_META[accountCountryCode];
    // Validate every country/currency snapshot, not only the first field: nested conflicts must never be relabelled.
    if (!supportedCountries.has(accountCountryCode)) return res.status(409).json({ message: 'Account country is not supported. Update the account country before saving estimates.' });
    if (incomingCountries.some(code=>!supportedCountries.has(code))) return res.status(400).json({ message: 'A supported project country is required.' });
    if (incomingCountries.some(code=>code!==accountCountryCode)) return res.status(409).json({ message: 'Project country does not match the registered account country. Reopen the planner to reload the correct market rates before saving.' });
    if (incomingCountries.length===0) return res.status(400).json({ message: 'Country market metadata is required before saving this Cost Estimate.' });
    if (incomingCurrencies.length===0) return res.status(400).json({ message: 'Currency metadata is required before saving this Cost Estimate.' });
    if (incomingCurrencies.some(code=>code!==market.currency)) return res.status(409).json({ message: 'Cost Estimate currency does not match the registered account country.' });
    if (incomingSymbols.some(symbol=>symbol!==market.symbol)) return res.status(409).json({ message: 'Cost Estimate currency symbol does not match the registered account country.' });
    // Malaysia alone uses state-specific rates; other markets use their configured country rate set.
    if (accountCountryCode === 'MY' && !incomingState) return res.status(400).json({ message: 'Project state / negeri is required for Malaysia.' });
    const now = new Date().toISOString(); const savedProjectCountry={...(quotation?.plannerState?.projectCountry||{}),...market,countryCode:accountCountryCode}; const normalized = { ...quotation, quotationId, role, [idKey(role)]: id, plannerType, countryCode:accountCountryCode,currency:market.currency,currencySymbol:market.symbol,plannerState:{...(quotation.plannerState||{}),countryCode:accountCountryCode,projectCountry:savedProjectCountry}, updatedAt: now, createdAt: quotation.createdAt || now };
    current.record.plannerRecords = current.record.plannerRecords || { build: [], renovation: [] }; current.record.plannerRecords.build = plannerList(current.record, 'build'); current.record.plannerRecords.renovation = plannerList(current.record, 'renovation');
    const list = current.record.plannerRecords[plannerType];
    const incomingType = quotationType(normalized.quotationType || normalized.plannerState?.quotationType);
    let index = list.findIndex(q => q?.quotationId === quotationId);

    // A quotationId is immutable to its Cost Estimate type. Switching Simple/Detail
    // must create or update the matching type record, never mutate the other type.
    if (index >= 0) {
      const existingType = quotationType(list[index]?.quotationType || list[index]?.plannerState?.quotationType);
      if (existingType !== incomingType) index = -1;
    }

    if (index >= 0) {
      const old = list[index];
      const type = incomingType;
      normalized.quotationNumber = old?.quotationNumber || normalized.quotationNumber || displayQuotationNumber(Math.max(1, nextBaseNumber(current.record, plannerType) - 1), type);
      const oldEstimateBase = estimateBase(old?.estimateNumber);
      normalized.estimateNumber = old?.estimateNumber
        ? displayEstimateNumber(oldEstimateBase || nextEstimateNumber(current.record, plannerType), plannerType, type)
        : (normalized.estimateNumber ? displayEstimateNumber(estimateBase(normalized.estimateNumber), plannerType, incomingType) : displayEstimateNumber(nextEstimateNumber(current.record, plannerType), plannerType, type));
      normalized.projectId = old?.projectId || old?.plannerState?.projectId || normalized.projectId;
      normalized.plannerState = { ...(normalized.plannerState || {}), projectId: normalized.projectId, quotationType: type };
      normalized.createdAt = old?.createdAt || normalized.createdAt;

      const oldRevision = old?.revision || {};
      const currentRevisionNumber = Number(String(oldRevision.current || '').replace(/^R/i, ''));
      const safeCurrentRevision = Number.isFinite(currentRevisionNumber) && currentRevisionNumber >= 0 ? currentRevisionNumber : 0;
      const oldComparable = revisionComparable(old, plannerType);
      const nextComparable = revisionComparable(normalized, plannerType);
      const changed = oldComparable !== nextComparable;

      if (old?.revision?.current) {
        normalized.revision = {
          current: changed ? revisionCode(safeCurrentRevision + 1) : old.revision.current,
          history: Array.isArray(old.revision.history) ? old.revision.history.map(entry => JSON.parse(JSON.stringify(entry))) : []
        };
      } else {
        normalized.revision = { current: changed ? 'R01' : 'R00', history: [] };
        if (changed) {
          normalized.revision.history.push({
            revision: 'R00',
            createdAt: old?.updatedAt || old?.createdAt || normalized.createdAt,
            snapshot: buildRevisionSnapshot(old, 'R00')
          });
        }
      }

      if (changed && old?.revision?.current) {
        normalized.revision.history.push({
          revision: old.revision.current,
          createdAt: old?.updatedAt || old?.createdAt || normalized.createdAt,
          snapshot: buildRevisionSnapshot(old, old.revision.current)
        });
      }

      list[index] = normalized;
    } else {
      const incomingProjectId = String(normalized.projectId || normalized.plannerState?.projectId || '').trim();
      const projectMatches = findProjectQuotations(current.record, plannerType, incomingProjectId);
      // A project can intentionally have TWO Cost Estimate records: Simple and Detail.
      // Only reuse an existing record when the estimate presentation type is also the same.
      // Project identity alone must never collapse Simple into Detail (or vice versa).
      const compatibleMatches = projectMatches.filter(q => quotationType(q?.quotationType || q?.plannerState?.quotationType) === incomingType && sameProjectIdentity(q, normalized));
      const projectMatch = compatibleMatches[0];
      if (projectMatch) {
        normalized.quotationId = projectMatch.quotationId;
        normalized.quotationNumber = projectMatch.quotationNumber || displayQuotationNumber(baseSequence(projectMatch.quotationNumber) || nextBaseNumber(current.record, plannerType));
        normalized.estimateNumber = projectMatch.estimateNumber
          ? displayEstimateNumber(estimateBase(projectMatch.estimateNumber) || nextEstimateNumber(current.record, plannerType), plannerType, incomingType)
          : displayEstimateNumber(nextEstimateNumber(current.record, plannerType), plannerType, incomingType);
        normalized.projectId = projectMatch.projectId || incomingProjectId;
        normalized.createdAt = projectMatch.createdAt || normalized.createdAt;
        normalized.plannerState = { ...(normalized.plannerState || {}), projectId: normalized.projectId, quotationType: quotationType(normalized.quotationType) };
        const old = projectMatch;
        const oldRevision = old?.revision || {};
        const currentRevisionNumber = Number(String(oldRevision.current || '').replace(/^R/i, ''));
        const safeCurrentRevision = Number.isFinite(currentRevisionNumber) && currentRevisionNumber >= 0 ? currentRevisionNumber : 0;
        const changed = revisionComparable(old, plannerType) !== revisionComparable(normalized, plannerType);
        normalized.revision = {
          current: changed ? revisionCode(safeCurrentRevision + 1) : (oldRevision.current || 'R00'),
          history: Array.isArray(oldRevision.history) ? oldRevision.history.map(entry => JSON.parse(JSON.stringify(entry))) : []
        };
        if (changed) normalized.revision.history.push({
          revision: oldRevision.current || 'R00',
          createdAt: old?.updatedAt || old?.createdAt || normalized.createdAt,
          snapshot: buildRevisionSnapshot(old, oldRevision.current || 'R00')
        });
        index = list.findIndex(q => q?.quotationId === projectMatch.quotationId);
        list[index] = normalized;
      } else {
        // If the other Cost Estimate type already exists, this is the second type
        // for the same project. Preserve project identity instead of creating a new project.
        const sameProject = projectMatches.find(q => sameProjectIdentity(q, normalized));
        const baseNumber = sameProject
          ? (baseSequence(sameProject.quotationNumber) || nextBaseNumber(current.record, plannerType))
          : nextBaseNumber(current.record, plannerType);
        const estimateNumber = sameProject
          ? (estimateBase(sameProject.estimateNumber) || nextEstimateNumber(current.record, plannerType))
          : nextEstimateNumber(current.record, plannerType);
        normalized.quotationId = `QT-${plannerType === 'renovation' ? 'REN' : 'BLD'}-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
        normalized.quotationNumber = displayQuotationNumber(baseNumber);
        normalized.estimateNumber = displayEstimateNumber(estimateNumber, plannerType, incomingType);
        normalized.projectId = incomingProjectId || (sameProject?.projectId || ((plannerType === 'renovation' ? 'PRJ-REN' : 'PRJ-BLD') + '-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 7).toUpperCase()));
        normalized.plannerState = { ...(normalized.plannerState || {}), projectId: normalized.projectId, quotationType: incomingType };
        normalized.revision = { current: 'R00', history: [] };
        if (!current.record.quotationRunningNumber || typeof current.record.quotationRunningNumber !== 'object') current.record.quotationRunningNumber = {}; current.record.quotationRunningNumber[plannerType] = baseNumber;
        if (!current.record.estimateRunningNumber || typeof current.record.estimateRunningNumber !== 'object') current.record.estimateRunningNumber = {}; current.record.estimateRunningNumber[plannerType] = estimateNumber;
        list.unshift(normalized);
      }
    }
    current.record.updatedAt = now;
    const updated = await github(pathFor(role, id), { method: 'PUT', body: JSON.stringify({ message: `${index >= 0 ? 'Update' : 'Save'} ${plannerType} quotation ${normalized.quotationNumber} (${normalized.estimateNumber})`, content: Buffer.from(JSON.stringify(current.record, null, 2) + '\n').toString('base64'), sha: current.sha }) }); if (!updated.response.ok) { console.error('Quotation write failed:', updated.data); return res.status(502).json({ message: 'Unable to save quotation record.' }); }
    return res.status(200).json({ success: true, quotation: normalized });
  } catch (error) { console.error('quotation storage error:', error); return res.status(500).json({ message: 'Unable to process quotation record.' }); }
}


export async function handleQuotations(request, env, cors) {
  const url = new URL(request.url);
  const headers = {};
  for (const [key,value] of request.headers.entries()) headers[key.toLowerCase()] = value;
  const req = {
    method: request.method,
    headers,
    query: Object.fromEntries(url.searchParams.entries()),
    body: request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.json().catch(()=>({}))
  };
  let statusCode = 200;
  const responseHeaders = new Headers(cors || {});
  const res = {
    setHeader(name,value) { responseHeaders.set(name,String(value)); return this; },
    status(code) { statusCode = code; return this; },
    json(value) {
      responseHeaders.set('Content-Type','application/json; charset=utf-8');
      responseHeaders.set('Cache-Control','no-store');
      return new Response(JSON.stringify(value),{status:statusCode,headers:responseHeaders});
    },
    end() { return new Response(null,{status:statusCode,headers:responseHeaders}); }
  };
  return await handler(req,res,env);
}
