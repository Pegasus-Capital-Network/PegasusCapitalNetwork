/* ============================================================================
   PEGASUS v72 — Deal Room Workspace (window.PegRoom)
   An operational collaboration workspace, not a submission modal.
   Loaded AFTER pegasus-api.js / pegasus-core.js on deal-rooms.html + deal-room.html.

   Includes:
     - Full-screen Capital Workspace creator (with optional NDA protection)
     - 9-stage Deal Room operational workspace + high-signal collaboration
     - Private Document Vault backed by Supabase Storage bucket `deal-docs`
       (drag-and-drop upload, category tags, 5-min signed URL preview/download, delete)
     - Member-directed Participant Invitations (Pegasus member search + external
       email invites via Resend + copyable link + revocation)
     - Confidentiality & NDA Gate (e-signature + immutable acceptance ledger)

   COMPLIANCE: Pegasus facilitates structured, member-directed collaboration.
   It does not lend, broker, recommend, match, or steer. The "intelligence" and
   "signal" surfaces describe alignment for the member to act on — they are not
   advice, endorsements, or guaranteed introductions.
   ============================================================================ */
(function(){
  const A = window.PegAPI;
  const S = window.PegStore;
  async function sb(){ try{ return await window.PegSB.ready; }catch(e){ return null; } }
  const live = ()=> S && S.get && S.get().mode === 'live';
  const esc = s => (s==null?'':String(s)).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const lbl = s => (s||'').replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
  const initials = n => (n||'·').split(/\s+/).map(w=>w[0]).slice(0,2).join('').toUpperCase();
  const ago = ts => { if(!ts) return ''; const d=(Date.now()-new Date(ts).getTime())/1e3;
    if(d<60) return 'just now'; if(d<3600) return Math.floor(d/60)+'m ago';
    if(d<86400) return Math.floor(d/3600)+'h ago'; return Math.floor(d/86400)+'d ago'; };

  /* ── Vault constants & validation helpers ───────────────────────────────── */
  const BUCKET = 'deal-docs';
  const MAX_FILE_BYTES = 50 * 1024 * 1024; // 50 MB (matches migration 118)
  const DOC_CATEGORIES = [
    ['diligence',  'Diligence'],
    ['deck',       'Deck'],
    ['financials', 'Financials'],
    ['legal',      'Legal'],
    ['media',      'Media'],
  ];
  const ALLOWED_EXT = new Set([
    'pdf','doc','docx','xls','xlsx','ppt','pptx','csv','txt',
    'png','jpg','jpeg','webp','mp4','mov','zip'
  ]);
  const BLOCKED_EXT = new Set(['html','htm','svg','js','mjs','cjs','exe','sh','bat','cmd','php']);
  const ALLOWED_MIME = new Set([
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/csv',
    'text/plain',
    'image/png',
    'image/jpeg',
    'image/webp',
    'video/mp4',
    'video/quicktime',
    'application/zip',
    'application/x-zip-compressed',
  ]);
  const INVITE_ROLES = [
    'Capital Partner',
    'Lender',
    'Co-Sponsor',
    'Broker / Advisor',
    'Legal Counsel',
    'Diligence Reviewer',
  ];
  const DEFAULT_NDA_TEXT =
    'Standard Pegasus Capital Network Mutual Confidentiality & Non-Disclosure Acknowledgment:\n\n' +
    '1. Confidential Information. All offering memoranda, financial schedules, rent rolls, term sheets, ' +
    'property media, and non-public discussions shared within this Capital Workspace are strictly confidential.\n' +
    '2. Permitted Use. You agree to review these materials solely for evaluating the stated transaction and ' +
    'not to redistribute them outside your direct underwriting or advisory team without the workspace owner\u2019s consent.\n' +
    '3. Independent Verification. Pegasus Capital Network facilitates member-directed collaboration only and ' +
    'is not a party to any transaction or confidentiality agreement.';

  function sanitizeFilename(name){
    const base = String(name || 'document').trim().split(/[\\/]/).pop() || 'document';
    const cleaned = base
      .replace(/\.{2,}/g, '.')
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[.-]+/, '')
      .slice(0, 120);
    return cleaned || 'document';
  }

  function formatBytes(bytes){
    const n = Number(bytes);
    if(!Number.isFinite(n) || n <= 0) return '';
    if(n < 1024) return n + ' B';
    if(n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function validateUploadFile(file){
    if(!file || !file.name) return { ok:false, reason:'No file selected.' };
    if(file.size > MAX_FILE_BYTES) return { ok:false, reason:'File exceeds the 50 MB vault limit (' + formatBytes(file.size) + ').' };
    if(file.size === 0) return { ok:false, reason:'File is empty.' };
    const parts = String(file.name).toLowerCase().split('.');
    const ext = parts.length > 1 ? parts[parts.length - 1] : '';
    if(!ext || BLOCKED_EXT.has(ext) || !ALLOWED_EXT.has(ext)){
      return { ok:false, reason:'Unsupported file type (.' + (ext || '?') + '). Allowed: PDF, Office, CSV, images, MP4/MOV, ZIP.' };
    }
    if(file.type && !ALLOWED_MIME.has(file.type)){
      // Some OSes emit empty or octet-stream for csv/docx/zip; allow when ext is explicitly whitelisted.
      if(file.type !== 'application/octet-stream'){
        return { ok:false, reason:'Unsupported MIME type (' + file.type + ').' };
      }
    }
    return { ok:true, ext };
  }

  function isPreviewableMime(mime, name){
    const m = String(mime || '').toLowerCase();
    const n = String(name || '').toLowerCase();
    if(m === 'application/pdf' || /\.pdf$/.test(n)) return 'pdf';
    if(m.startsWith('image/') || /\.(png|jpe?g|webp)$/.test(n)) return 'image';
    return null;
  }

  function randomId(){
    try{
      if(window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    }catch(_){}
    return 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  function buildLocalInviteUrl(roomId, token, isExternal){
    const origin = (window.location && window.location.origin) || 'https://pegasuscapitalnetwork.com';
    const roomPath = '/deal-room.html?id=' + encodeURIComponent(roomId) + '&invite=' + encodeURIComponent(token);
    if(isExternal) return origin + '/signup.html?next=' + encodeURIComponent(roomPath);
    return origin + roomPath;
  }

  /* ── Visibility model (protected by default) ────────────────────────────── */
  const VIS = {
    private:             { ic:'\u25C9', name:'Private',              desc:'Only you. A staging space to structure the opportunity before inviting anyone.' },
    invite_only:         { ic:'\u2709', name:'Invite-Only',          desc:'You and the specific members you invite. The default for protected collaboration.' },
    ambassador_reviewed: { ic:'\u2726', name:'Ambassador-Reviewed',  desc:'An ambassador reviews the opportunity before any aligned member is invited.' },
    institutional:       { ic:'\u25A4', name:'Institutional',        desc:'Visible to verified institutional members within the network. Member-directed.' },
    aligned_only:        { ic:'\u25C8', name:'Aligned-Only',         desc:'Surfaced only to members whose stated capital profile aligns. No outreach is automatic.' },
  };
  const VIS_ORDER = ['private','invite_only','ambassador_reviewed','institutional','aligned_only'];

  /* ── Pegasus guidance copy (helps the member articulate — never advises) ── */
  const GUIDANCE = [
    ['Lead with the objective', 'State plainly what is being pursued and the outcome you want. Clarity attracts aligned capital.'],
    ['Frame the why', 'A short strategic context \u2014 market, timing, thesis \u2014 lets reviewers understand fit quickly.'],
    ['Be specific on structure', 'Capital request, structure type, and timeline let the right participants self-select in.'],
    ['Protect sensitive files', 'Enable the Confidentiality & NDA gate so invited reviewers sign before accessing your Document Vault.'],
  ];

  function signals(d){
    const seed = (String(d.id||'').split('').reduce((a,c)=>a+c.charCodeAt(0),0)) || 7;
    const pool = [
      ['var(--green)','Aligned capital profiles detected', 'Within your stated structure'],
      ['var(--teal)', 'Institutional appetite present',     'Member-directed review'],
      ['var(--blue-lt)','Strategic partner profiles nearby','By market & asset type'],
      ['var(--amber)','Operator compatibility noted',       'Based on shared parameters'],
    ];
    const n = 2 + (seed % 2);
    return pool.slice(0, n);
  }

  function currentMember(){
    const st = S && S.get ? S.get() : {};
    const p = st.profile || {};
    const u = st.user || {};
    return {
      id: u.id || 'me',
      name: p.full_name || st.name || 'You',
      email: u.email || p.email || '',
      isAdmin: !!(S && typeof S.isAdmin === 'function' && S.isAdmin()),
    };
  }

  function isOwner(d){
    const me = currentMember();
    if(!d) return false;
    if(!live()) return true;
    return d.owner_id === me.id || me.isAdmin;
  }

  function myParticipantRow(d){
    const me = currentMember();
    const parts = (d && d.participants) || [];
    return parts.find(p => p.user_id && p.user_id === me.id && p.status !== 'revoked') || null;
  }

  function needsNdaGate(d){
    if(!d || !d.require_nda) return false;
    if(isOwner(d)) return false;
    const mine = myParticipantRow(d);
    return !(mine && mine.nda_accepted_at);
  }

  /* ══════════════════════════════════════════════════════════════════════════
     DATA ACCESS
     ══════════════════════════════════════════════════════════════════════════ */
  async function createWorkspace(p){
    const c = await sb();
    if(live() && c){
      const uid = S.get().user.id;
      const payload = {
        owner_id: uid, name: p.name || 'Untitled Opportunity',
        objective: p.objective || null, deal_type: p.structure_type || null,
        structure_type: p.structure_type || null, amount: +p.amount || 0,
        ltv: p.ltv || null, location: p.market || null, timeline: p.timeline || null,
        target_outcome: p.target_outcome || null, visibility: p.visibility || 'invite_only',
        require_nda: !!p.require_nda, nda_text: p.nda_text || null,
        workflow_state: 'draft',
      };
      let { data, error } = await c.from('deal_rooms').insert(payload).select().single();
      // Graceful fallback if migration 118 hasn't been applied yet on a preview DB.
      if(error && /require_nda|nda_text|column/i.test(error.message || '')){
        delete payload.require_nda;
        delete payload.nda_text;
        const retry = await c.from('deal_rooms').insert(payload).select().single();
        data = retry.data; error = retry.error;
      }
      if(error) throw error;
      S.set({ dealRooms: [data, ...S.get().dealRooms] });
      return data;
    }
    const room = { id:'dr_'+Date.now(), owner_id:'me', workflow_state:'draft', stage:0, alignment_score:0,
      status:'active', visibility:p.visibility||'invite_only', require_nda:!!p.require_nda,
      nda_text:p.nda_text||null, name:p.name, objective:p.objective,
      deal_type:p.structure_type, structure_type:p.structure_type, amount:+p.amount||0, ltv:p.ltv,
      location:p.market, timeline:p.timeline, target_outcome:p.target_outcome,
      participants:[], documents:[], activity:[], messages:[] };
    S.set({ dealRooms:[room, ...S.get().dealRooms] });
    return room;
  }

  async function acceptInviteIfPresent(roomId){
    const params = new URLSearchParams(window.location.search || '');
    const token = (params.get('invite') || '').trim();
    if(!token || !roomId) return null;
    const c = await sb();
    if(!live() || !c) return null;
    try{
      const { data, error } = await c.rpc('accept_deal_room_invite', { p_room: roomId, p_token: token });
      if(error) throw error;
      // Clean ?invite= from URL bar once accepted
      try{
        params.delete('invite');
        const nextUrl = window.location.pathname + (params.toString() ? '?' + params.toString() : '');
        window.history.replaceState({}, '', nextUrl);
      }catch(_){}
      window.Pegasus.toast('\u2713','var(--green-dim)','Invitation accepted','You now have access to this Capital Workspace.');
      return data;
    }catch(e){
      console.warn('[PegRoom] invite accept warning:', e && e.message);
      return null;
    }
  }

  async function getRoom(id){
    let d = (S.get().dealRooms||[]).find(r=>r.id===id) || (S.get().dealRooms||[])[0] || {};
    const c = await sb();
    if(live() && c && id){
      try{
        const [{data:room},{data:parts},{data:docs},{data:msgs},{data:acts}] = await Promise.all([
          c.from('deal_rooms').select('*').eq('id',id).maybeSingle(),
          c.from('deal_room_participants').select('*').eq('deal_room_id',id).order('created_at',{ascending:true}),
          c.from('deal_room_documents').select('*').eq('deal_room_id',id).order('created_at',{ascending:false}),
          c.from('deal_room_messages').select('*').eq('deal_room_id',id).order('created_at',{ascending:true}),
          c.from('deal_room_activity').select('*').eq('deal_room_id',id).order('created_at',{ascending:false}).limit(25),
        ]);
        if(room) d = { ...d, ...room };
        d.participants = (parts || d.participants || []).filter(p => p.status !== 'revoked');
        d.documents    = docs  || [];
        d.messages     = msgs  || [];
        d.activity     = acts  || [];
      }catch(e){ console.warn('[PegRoom] live fetch partial:', e); }
    }
    if(!d.messages || !d.messages.length) d.messages = demoMessages(d);
    return d;
  }

  async function postMessage(roomId, kind, body){
    const c = await sb();
    if(live() && c){
      const { data, error } = await c.rpc('post_room_message', { p_room:roomId, p_kind:kind, p_body:body, p_parent:null });
      if(error) throw error; return data;
    }
    const me = currentMember();
    return { id:'m_'+Date.now(), author_id:'me', author_name:me.name, kind, body, created_at:new Date().toISOString() };
  }

  async function requestIntroduction(roomId, note){
    const c = await sb();
    if(live() && c){
      const { data, error } = await c.rpc('request_introduction', { p_room:roomId, p_note:note||'' });
      if(error) throw error; return data;
    }
    return { id:'m_'+Date.now(), author_id:'me', author_name:currentMember().name, kind:'introduction', body:note||'Requested a structured introduction.', created_at:new Date().toISOString() };
  }

  async function setVisibility(roomId, v){
    const c = await sb();
    if(live() && c){
      const { data, error } = await c.from('deal_rooms').update({ visibility:v }).eq('id',roomId).select().single();
      if(error) throw error;
      S.set({ dealRooms: S.get().dealRooms.map(r=>r.id===roomId?{...r,visibility:v}:r) });
      return data;
    }
    S.set({ dealRooms: S.get().dealRooms.map(r=>r.id===roomId?{...r,visibility:v}:r) });
    return { id:roomId, visibility:v };
  }

  async function saveNdaSettings(roomId, requireNda, ndaText){
    const c = await sb();
    if(live() && c){
      const { data, error } = await c.rpc('update_deal_room_settings', {
        p_room: roomId,
        p_visibility: null,
        p_require_nda: !!requireNda,
        p_nda_text: ndaText == null ? '' : String(ndaText),
      });
      if(error) throw error;
      S.set({ dealRooms: S.get().dealRooms.map(r=>r.id===roomId?{...r,require_nda:!!requireNda,nda_text:data.nda_text}:r) });
      return data;
    }
    CURRENT.require_nda = !!requireNda;
    CURRENT.nda_text = ndaText || null;
    return CURRENT;
  }

  async function uploadVaultFiles(roomId, files, category){
    const list = Array.from(files || []);
    if(!list.length) return [];
    const c = await sb();
    const uploaded = [];
    for(let i = 0; i < list.length; i++){
      const file = list[i];
      const check = validateUploadFile(file);
      if(!check.ok) throw new Error(file.name + ': ' + check.reason);
      setVaultProgress('Uploading ' + (i + 1) + ' of ' + list.length + ' \u00B7 ' + file.name + ' (' + formatBytes(file.size) + ')\u2026');
      const safeName = sanitizeFilename(file.name);
      const storagePath = roomId + '/' + randomId() + '-' + safeName;

      if(live() && c){
        const { error: upErr } = await c.storage.from(BUCKET).upload(storagePath, file, {
          cacheControl: '3600',
          contentType: file.type || undefined,
          upsert: false,
        });
        if(upErr) throw upErr;

        const { data: doc, error: regErr } = await c.rpc('register_deal_room_document', {
          p_room: roomId,
          p_name: file.name,
          p_storage_path: storagePath,
          p_doc_type: check.ext.toUpperCase(),
          p_category: category || 'diligence',
          p_file_size: file.size,
          p_mime_type: file.type || null,
          p_notes: null,
        });
        if(regErr){
          // Roll back orphaned storage object if metadata registration failed
          try{ await c.storage.from(BUCKET).remove([storagePath]); }catch(_){}
          throw regErr;
        }
        uploaded.push(doc);
      } else {
        uploaded.push({
          id: 'doc_' + Date.now() + '_' + i,
          deal_room_id: roomId,
          name: file.name,
          doc_type: check.ext.toUpperCase(),
          category: category || 'diligence',
          status: 'verified',
          file_size: file.size,
          mime_type: file.type || '',
          storage_path: storagePath,
          uploaded_by: currentMember().id,
          created_at: new Date().toISOString(),
        });
      }
    }
    return uploaded;
  }

  async function getSignedDocUrl(storagePath){
    const c = await sb();
    if(!live() || !c || !storagePath) return null;
    const { data, error } = await c.storage.from(BUCKET).createSignedUrl(storagePath, 300);
    if(error) throw error;
    return data && data.signedUrl ? data.signedUrl : null;
  }

  async function removeVaultDoc(docId){
    const c = await sb();
    if(live() && c){
      const { data, error } = await c.rpc('delete_deal_room_document', { p_doc_id: docId });
      if(error) throw error;
      if(data && data.storage_path){
        try{ await c.storage.from(BUCKET).remove([data.storage_path]); }catch(e){
          console.warn('[PegRoom] storage cleanup warning:', e && e.message);
        }
      }
      return data;
    }
    return { deleted_id: docId };
  }

  async function searchInvitees(roomId, query){
    const c = await sb();
    if(live() && c){
      const { data, error } = await c.rpc('search_deal_room_invitees', { p_room: roomId, p_query: query });
      if(error) throw error;
      return data || [];
    }
    return [];
  }

  async function sendParticipantInvite({ roomId, userId, email, displayName, role, note }){
    const c = await sb();
    if(live() && c){
      const { data, error } = await c.rpc('invite_deal_room_participant', {
        p_room: roomId,
        p_user_id: userId || null,
        p_email: email || null,
        p_display_name: displayName || null,
        p_role: role || 'Capital Partner',
      });
      if(error) throw error;

      const part = data && data.participant;
      const token = data && data.invite_token;
      const isExternal = !!(data && data.is_external);
      let inviteUrl = buildLocalInviteUrl(roomId, token || '', isExternal);
      let emailed = false;

      // Best-effort email dispatch via authenticated serverless function
      try{
        const sessRes = await c.auth.getSession();
        const accessToken = sessRes && sessRes.data && sessRes.data.session && sessRes.data.session.access_token;
        if(accessToken && part && part.id){
          const r = await fetch('/.netlify/functions/deal-room-invite', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer ' + accessToken,
            },
            body: JSON.stringify({
              deal_room_id: roomId,
              participant_id: part.id,
              note: note || '',
            }),
          });
          const j = await r.json().catch(()=>({}));
          if(j && j.invite_url) inviteUrl = j.invite_url;
          emailed = !!(j && j.emailed);
        }
      }catch(e){
        console.warn('[PegRoom] email invite dispatch fallback:', e && e.message);
      }

      return { participant: part, inviteUrl, emailed, isExternal };
    }

    const tok = randomId().replace(/-/g,'');
    const part = {
      id: 'p_' + Date.now(),
      deal_room_id: roomId,
      user_id: userId || null,
      email: email || null,
      display_name: displayName || (email ? email.split('@')[0] : 'Invited Member'),
      role: role || 'Capital Partner',
      status: 'invited',
      invite_token: tok,
      created_at: new Date().toISOString(),
    };
    return { participant: part, inviteUrl: buildLocalInviteUrl(roomId, tok, !userId), emailed: false, isExternal: !userId };
  }

  async function revokeParticipant(roomId, participantId){
    const c = await sb();
    if(live() && c){
      const { data, error } = await c.rpc('revoke_deal_room_participant', {
        p_room: roomId,
        p_participant_id: participantId,
      });
      if(error) throw error;
      return data;
    }
    return { id: participantId, status: 'revoked' };
  }

  async function signRoomNda(roomId, signerName){
    const c = await sb();
    if(live() && c){
      const { data, error } = await c.rpc('accept_deal_room_nda', {
        p_room: roomId,
        p_signer_name: signerName,
        p_nda_version: 'v1',
        p_user_agent: (navigator && navigator.userAgent) || '',
      });
      if(error) throw error;
      return data;
    }
    const mine = myParticipantRow(CURRENT);
    if(mine) mine.nda_accepted_at = new Date().toISOString();
    return { participant: mine };
  }

  function demoMessages(d){
    const owner = currentMember().name;
    return [
      { id:'seed1', author_name:owner, kind:'update', created_at:new Date(Date.now()-864e5).toISOString(),
        body:'Opened this workspace to structure the opportunity. Capital request and target outcome are in the overview \u2014 happy to walk any aligned participant through the thesis.' },
      { id:'seed2', author_name:'Pegasus', kind:'note', created_at:new Date(Date.now()-43e5).toISOString(),
        body:'Workspace is set to '+(VIS[d.visibility||'invite_only'].name)+'. Invite participants when the structure is ready for review.' },
    ];
  }

  /* ══════════════════════════════════════════════════════════════════════════
     CREATION EXPERIENCE — large structured workspace panel
     ══════════════════════════════════════════════════════════════════════════ */
  let DRAFT = { visibility:'invite_only', require_nda:true };

  function launchCreate(){
    DRAFT = { visibility:'invite_only', require_nda:true };
    const tips = GUIDANCE.map(g=>`<div class="gd-tip"><b>${g[0]}.</b> ${g[1]}</div>`).join('');
    const html = `
    <div class="ws-scrim" onclick="if(event.target===this)PegRoom.closeCreate()">
      <div class="ws-panel peg-dark-host">
        <button class="ws-x" onclick="PegRoom.closeCreate()">\u2715</button>
        <div class="ws-main">
          <div class="ws-eyebrow">Pegasus Capital Network \u00B7 Opportunity Workspace</div>
          <h1 class="ws-title">Launch a Capital Workspace</h1>
          <p class="ws-lede">A protected operational environment where an opportunity becomes real \u2014 structured overview, secure Document Vault, and curated participation in one place.</p>

          <div class="ws-sec">
            <div class="ws-sec-h"><span class="ws-sec-n">01</span><span class="ws-sec-t">Opportunity Overview</span><span class="ws-sec-s">What &amp; why</span></div>
            <div class="field"><label class="label">Opportunity Name</label>
              <input class="input" id="w_name" placeholder="e.g. Lakeside Industrial Park \u2014 Acquisition &amp; Reposition"></div>
            <p class="ws-help">Give it a name a reviewer can recognize at a glance.</p>
            <div class="field"><label class="label">Vision / Objective</label>
              <textarea class="ws-textarea" id="w_obj" placeholder="What is being pursued, and what outcome are you driving toward?"></textarea></div>
            <div class="field"><label class="label">Strategic Context \u2014 why this matters</label>
              <textarea class="ws-textarea" id="w_ctx" placeholder="Market, timing, thesis. The context that helps aligned capital understand fit quickly."></textarea></div>
          </div>

          <div class="ws-sec">
            <div class="ws-sec-h"><span class="ws-sec-n">02</span><span class="ws-sec-t">Capital Structure</span><span class="ws-sec-s">How</span></div>
            <div class="row2">
              <div class="field"><label class="label">Capital Request</label><input class="input input-mono" id="w_amt" placeholder="3,500,000"></div>
              <div class="field"><label class="label">Structure Type</label><input class="input" id="w_type" placeholder="Bridge \u00B7 Senior Debt \u00B7 Pref Equity"></div>
            </div>
            <div class="row2">
              <div class="field"><label class="label">Timeline</label><input class="input" id="w_time" placeholder="e.g. Close within 60 days"></div>
              <div class="field"><label class="label">Market</label><input class="input" id="w_mkt" placeholder="Denver, CO"></div>
            </div>
            <div class="field"><label class="label">Target Outcome</label><input class="input" id="w_out" placeholder="e.g. Term sheet from an aligned capital partner"></div>
          </div>

          <div class="ws-sec">
            <div class="ws-sec-h"><span class="ws-sec-n">03</span><span class="ws-sec-t">Visibility &amp; Protection</span><span class="ws-sec-s">Who sees this</span></div>
            <p class="ws-help">Start protected. You control who enters the workspace \u2014 widen visibility only when the opportunity is ready.</p>
            <div class="ws-vis" id="w_vis">
              ${VIS_ORDER.map(k=>`
                <div class="ws-vis-opt ${k==='invite_only'?'on':''}" data-v="${k}" onclick="PegRoom.pickVis('${k}')">
                  <div class="ws-vis-ic">${VIS[k].ic}</div>
                  <div><div class="ws-vis-name">${VIS[k].name}</div><div class="ws-vis-desc">${VIS[k].desc}</div></div>
                </div>`).join('')}
            </div>
            <label class="nda-check" style="margin-top:16px">
              <input type="checkbox" id="w_nda" checked onchange="PegRoom.toggleDraftNda(this.checked)">
              <span><b>Require Confidentiality &amp; NDA acknowledgment</b> before invited participants can view or download Document Vault files.</span>
            </label>
          </div>
        </div>

        <div class="ws-rail">
          <div class="gd-card">
            <div class="gd-h"><img src="/assets/brand/pegasus-symbol.svg" alt=""><span class="gd-h-t">Pegasus Guidance</span></div>
            ${tips}
          </div>
          <div class="gd-card">
            <div class="gd-h"><span class="gd-h-t">Match Engine \u00B7 Quiet Signals</span></div>
            <div class="gd-sig"><span class="gd-dot" style="color:var(--green)"></span><div><div class="gd-sig-t">Aligned capital is active in your market</div><div class="gd-sig-s">Surfaces once the workspace is live</div></div></div>
            <div class="gd-sig"><span class="gd-dot" style="color:var(--teal)"></span><div><div class="gd-sig-t">Institutional appetite present</div><div class="gd-sig-s">Member-directed \u00B7 no automatic outreach</div></div></div>
            <div class="gd-note">Signals describe alignment for you to act on. Pegasus does not recommend, broker, or guarantee any introduction.</div>
          </div>
        </div>

        <div class="ws-foot in-main">
          <div class="ws-err" id="w_err"></div>
          <button class="btn btn-ghost" onclick="PegRoom.closeCreate()">Cancel</button>
          <button class="btn btn-pri" id="w_go" onclick="PegRoom.submitCreate()">Launch Workspace \u2192</button>
        </div>
      </div>
    </div>`;
    window.Pegasus.modal(html);
  }
  function pickVis(k){
    DRAFT.visibility = k;
    document.querySelectorAll('#w_vis .ws-vis-opt').forEach(e=>e.classList.toggle('on', e.dataset.v===k));
  }
  function toggleDraftNda(on){ DRAFT.require_nda = !!on; }
  function closeCreate(){ window.Pegasus.closeModal(); }

  async function submitCreate(){
    const val = id => (document.getElementById(id)||{}).value || '';
    const err = document.getElementById('w_err'); const go = document.getElementById('w_go');
    const name = val('w_name').trim();
    if(!name){ if(err) err.textContent='Give the opportunity a name to continue.'; return; }
    const ndaEl = document.getElementById('w_nda');
    const payload = {
      name, objective:[val('w_obj').trim(), val('w_ctx').trim()].filter(Boolean).join('\n\n'),
      amount:+(val('w_amt').replace(/[^0-9.]/g,''))||0, structure_type:val('w_type').trim()||'Opportunity',
      timeline:val('w_time').trim(), market:val('w_mkt').trim(), target_outcome:val('w_out').trim(),
      ltv:'\u2014', visibility:DRAFT.visibility, require_nda: ndaEl ? !!ndaEl.checked : !!DRAFT.require_nda,
    };
    if(err) err.textContent=''; if(go){ go.disabled=true; go.textContent='Launching\u2026'; }
    try{
      const room = await createWorkspace(payload);
      window.Pegasus.toast('\u25C8','var(--blue-dim)','Workspace launched', VIS[payload.visibility].name+' \u00B7 '+name);
      setTimeout(()=>{ location.href='/deal-room.html?id='+room.id; }, 650);
    }catch(e){
      console.error('[PegRoom] launch failed:', e);
      if(go){ go.disabled=false; go.textContent='Launch Workspace \u2192'; }
      let m=(e&&e.message)||'Could not launch workspace.';
      if(/row-level security|violates|policy/i.test(m)) m='Your access layer doesn\u2019t permit a new workspace yet, or access is still syncing. On Pro/Gold? Refresh and retry.';
      if(err) err.textContent=m;
    }
  }

  /* ══════════════════════════════════════════════════════════════════════════
     OPERATIONAL WORKSPACE — deal-room.html
     ══════════════════════════════════════════════════════════════════════════ */
  let CURRENT = null, COMPOSE_KIND = 'update', UPLOAD_CATEGORY = 'diligence';
  let INVITE_TAB = 'member', INVITE_SELECTED = null, INVITE_SEARCH_TIMER = null;

  async function mountWorkspace(id){
    await acceptInviteIfPresent(id);
    const d = await getRoom(id); CURRENT = d;
    const WF = A.WF, idx = Math.max(0, WF.indexOf(d.workflow_state||'draft'));
    window.Pegasus.mountApp({ active:'Deal Rooms', title:d.name||'Capital Workspace',
      sub:(d.structure_type||d.deal_type||'Opportunity')+' \u00B7 '+(d.location||'\u2014') });
    const v = document.getElementById('pegView');
    const vmeta = VIS[d.visibility||'invite_only'] || VIS.invite_only;
    const owner = isOwner(d);
    const ndaLocked = needsNdaGate(d);

    const header = `
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:18px;flex-wrap:wrap">
        <a class="link" href="/deal-rooms.html">\u2190 All Workspaces</a>
        <span class="vis-badge" ${owner?'onclick="PegRoom.cycleVis()" title="Click to change visibility"':''}><span class="dot" style="background:var(--blue)"></span>${vmeta.name}</span>
        <span class="nda-pill ${d.require_nda?'on':''}" ${owner?'onclick="PegRoom.openNdaSettings()" title="Configure NDA &amp; confidentiality gate"':''}>\uD83D\uDD12 ${d.require_nda?'NDA Required':'NDA Off'}</span>
        <span style="flex:1"></span>
        <a class="btn btn-sm btn-ghost" href="/inspections?deal_room=${encodeURIComponent(d.id || id || '')}" title="Book an independent construction draw inspector linked to this workspace">\uD83D\uDD0D Book Draw Inspector</a>
        ${owner && idx<WF.length-1
          ? `<button class="btn btn-sm btn-pri" onclick="PegRoom.advance()">Advance \u2192 ${lbl(WF[idx+1])}</button>`
          : idx>=WF.length-1 ? `<span class="tag tag-g">\u25CF Closed</span>` : ''}
      </div>`;

    const ndaBanner = ndaLocked ? `
      <div class="banner bn-info" style="margin-bottom:16px">
        <div class="banner-msg">\uD83D\uDD12 <span><b>Confidentiality Required:</b> Review and sign the workspace NDA below to unlock the Document Vault.</span></div>
        <a class="btn btn-sm btn-pri" href="#vaultCard">Review NDA \u2193</a>
      </div>` : '';

    const stats = `
      <div class="grid g4" style="margin-bottom:16px">
        <div class="stat" style="--accent:var(--blue)"><div class="stat-l">Capital Request</div><div class="stat-v" style="margin-top:6px">${window.Pegasus.fmt(d.amount)}</div><div class="stat-m" style="color:var(--text3)">${esc(d.timeline||'Timeline open')}</div></div>
        <div class="stat" style="--accent:var(--teal)"><div class="stat-l">Capital Alignment</div><div class="stat-v" style="margin-top:6px;color:var(--teal)">${d.alignment_score||0}<small>/100</small></div><div class="stat-m" style="color:var(--teal)">${(d.alignment_score||0)>=85?'High alignment':'Building'}</div></div>
        <div class="stat" style="--accent:var(--green)"><div class="stat-l">Participants</div><div class="stat-v" style="margin-top:6px;color:var(--green)">${(d.participants||[]).length}</div><div class="stat-m" style="color:var(--text3)">${d.require_nda?'NDA Protected':'Curated'}</div></div>
        <div class="stat" style="--accent:var(--amber)"><div class="stat-l">Workflow</div><div class="stat-v" style="margin-top:6px;font-size:15px;font-family:var(--serif);font-weight:300">${lbl(d.workflow_state)}</div><div class="stat-m" style="color:var(--text3)">Stage ${idx+1} of ${WF.length}</div></div>
      </div>`;

    const flow = `<div class="flow" style="margin-bottom:18px">${WF.map((w,i)=>`<div class="flow-i ${i<idx?'done':i===idx?'active':''}"><div class="flow-line"></div><div class="flow-node">${i<idx?'\u2713':i+1}</div><div class="flow-lbl">${lbl(w)}</div></div>`).join('')}</div>`;

    const body = `
      <div class="dw">
        <div class="dw-col">
          ${overviewCard(d)}
          ${collabCard(d)}
          <div id="vaultCard">${vaultCard(d)}</div>
        </div>
        <div class="dw-col">
          ${intelCard(d)}
          <div id="participantsCard">${participantsCard(d)}</div>
          ${activityCard(d)}
        </div>
      </div>`;

    v.insertAdjacentHTML('beforeend', `<div class="dr-rebuild">${header}${ndaBanner}${stats}${flow}${body}</div>`);
    renderThread(d);
    wireVaultDropzone();
  }

  function overviewCard(d){
    const kv = [['Structure', d.structure_type||d.deal_type||'\u2014'],['Market', d.location||'\u2014'],
      ['Timeline', d.timeline||'\u2014'],['Target Outcome', d.target_outcome||'\u2014']];
    return `<div class="card"><div class="card-head"><div class="card-title">Opportunity Overview</div></div>
      <div class="card-body">
        ${d.objective?`<div style="font-size:13.5px;line-height:1.7;color:var(--text);white-space:pre-wrap;margin-bottom:16px">${esc(d.objective)}</div>`:'<div style="color:var(--text3);font-size:12px;margin-bottom:12px">No objective written yet.</div>'}
        ${kv.map(r=>`<div class="kv"><span class="kv-k">${r[0]}</span><span class="kv-v">${esc(r[1])}</span></div>`).join('')}
      </div></div>`;
  }

  function collabCard(d){
    const kinds = [['update','Update'],['introduction','Introduction'],['diligence','Diligence'],['note','Note']];
    return `<div class="card"><div class="card-head"><div class="card-title">Collaboration</div>
        <span style="font-size:9px;font-family:var(--mono);color:var(--text3);text-transform:uppercase;letter-spacing:0.08em">High-signal \u00B7 curated</span></div>
      <div class="card-body">
        <div class="thread" id="thread"></div>
        <div class="composer">
          <div class="collab-kinds" style="margin-bottom:10px">${kinds.map(k=>`<div class="ck ${k[0]==='update'?'on':''}" data-k="${k[0]}" onclick="PegRoom.setKind('${k[0]}')">${k[1]}</div>`).join('')}</div>
          <textarea class="ws-textarea" id="composeBody" placeholder="Share a structured update, request an introduction, or note diligence \u2014 intentional and high-signal."></textarea>
          <div style="display:flex;align-items:center;gap:10px;margin-top:10px">
            <span style="flex:1;font-size:10px;color:var(--text3);font-family:var(--mono)" id="composeHint">Posting as an Update</span>
            <button class="btn btn-sm btn-ghost" onclick="PegRoom.requestIntro()">Request Introduction</button>
            <button class="btn btn-sm btn-pri" onclick="PegRoom.send()">Post \u2192</button>
          </div>
        </div>
        <div class="compliance-note">Communication here is intentional and member-directed. Do not share sensitive personal or financial identifiers. Pegasus does not verify participants, broker deals, or guarantee any introduction.</div>
      </div></div>`;
  }

  function renderThread(d){
    const t = document.getElementById('thread'); if(!t) return;
    const msgs = d.messages || [];
    if(!msgs.length){ t.innerHTML='<div style="color:var(--text3);font-size:12px;padding:8px 0">No updates yet. Open the collaboration with a clear first update.</div>'; return; }
    t.innerHTML = msgs.map(m=>{
      const who = m.author_name || (m.author_id===currentMember().id?currentMember().name:'Member');
      const k = m.kind||'update';
      return `<div class="msg">
        <div class="msg-av">${esc(initials(who))}</div>
        <div class="msg-b">
          <div class="msg-top"><span class="msg-who">${esc(who)}</span><span class="msg-kind mk-${k}">${k}</span><span class="msg-time">${ago(m.created_at)}</span></div>
          <div class="msg-text">${esc(m.body)}</div>
        </div></div>`;
    }).join('');
  }

  function vaultCard(d){
    const docs = d.documents || [];
    const owner = isOwner(d);
    const me = currentMember();
    const locked = needsNdaGate(d);
    const iconFor = n => /\.pdf/i.test(n)?'\uD83D\uDCC4':/\.(xls|xlsx|csv)/i.test(n)?'\uD83D\uDCCA':/\.(png|jpg|jpeg|webp)/i.test(n)?'\uD83D\uDDBC\uFE0F':/\.(mp4|mov)/i.test(n)?'\uD83C\uDFA5':/\.(ppt|pptx)/i.test(n)?'\uD83D\uDCD1':/\.zip/i.test(n)?'\uD83D\uDCE6':'\uD83D\uDCC1';

    if(locked){
      const ndaBody = (d.nda_text && d.nda_text.trim()) || DEFAULT_NDA_TEXT;
      return `<div class="card"><div class="card-head"><div class="card-title">Document Vault</div>
          <span class="nda-badge">\uD83D\uDD12 NDA Locked</span></div>
        <div class="card-body">
          <div class="nda-gate">
            <div class="nda-head">
              <div style="font-size:15px;font-weight:600">Confidentiality &amp; Non-Disclosure Acknowledgment</div>
            </div>
            <div style="font-size:12px;color:var(--text2);line-height:1.55">The workspace owner requires a confidentiality acknowledgment before opening or downloading deal documents.</div>
            <div class="nda-text">${esc(ndaBody)}</div>
            <div class="field" style="margin-bottom:10px">
              <label class="label">Full Legal Name (Electronic Signature)</label>
              <input class="input" id="ndaSignerName" value="${esc(me.name !== 'You' ? me.name : '')}" placeholder="Type your full name">
            </div>
            <label class="nda-check">
              <input type="checkbox" id="ndaAgreeCheck">
              <span>I have read and agree to the confidentiality terms above for <b>${esc(d.name || 'this Capital Workspace')}</b>.</span>
            </label>
            <div id="ndaErr" style="font-size:11px;font-family:var(--mono);color:var(--red);min-height:16px;margin-bottom:8px"></div>
            <button class="btn btn-pri" id="ndaSignBtn" onclick="PegRoom.submitNda()">Accept Confidentiality &amp; Unlock Vault \u2192</button>
          </div>
        </div></div>`;
    }

    const canDelete = doc => owner || (doc.uploaded_by && doc.uploaded_by === me.id);

    return `<div class="card"><div class="card-head"><div class="card-title">Document Vault</div>
        <span style="font-size:9px;font-family:var(--mono);color:var(--text3)">${docs.length} file${docs.length===1?'':'s'}${d.require_nda?' \u00B7 NDA protected':''}</span></div>
      <div class="card-body">
        <div class="vault-bar">
          <div class="vault-cats" id="vaultCats">
            ${DOC_CATEGORIES.map(c=>`<span class="vc ${c[0]===UPLOAD_CATEGORY?'on':''}" data-cat="${c[0]}" onclick="PegRoom.setUploadCategory('${c[0]}')">${c[1]}</span>`).join('')}
          </div>
          <span style="font-size:9.5px;font-family:var(--mono);color:var(--text3)">Upload tag: <b id="vaultCatLabel">${esc(lbl(UPLOAD_CATEGORY))}</b></span>
        </div>
        <div class="vault" id="vaultGrid">
          ${docs.map(doc=>{
            const n = doc.name || doc.n || 'Document';
            const meta = [lbl(doc.category || doc.doc_type || 'file'), formatBytes(doc.file_size), ago(doc.created_at)].filter(Boolean).join(' \u00B7 ');
            const hasFile = !!doc.storage_path;
            return `<div class="doc" data-doc-id="${esc(doc.id||'')}">
              <div class="doc-ic">${iconFor(n)}</div>
              <div class="doc-info">
                <div class="doc-n" title="${esc(n)}">${esc(n)}</div>
                <div class="doc-m">${esc(meta || (doc.status || 'stored'))}</div>
              </div>
              <div class="doc-acts">
                ${hasFile ? `<button class="doc-btn" title="Open / Download" onclick="PegRoom.openDoc('${esc(doc.id||'')}')">\u2197</button>` : ''}
                ${canDelete(doc) ? `<button class="doc-btn danger" title="Remove document" onclick="PegRoom.deleteDoc('${esc(doc.id||'')}')">\u2715</button>` : ''}
              </div>
            </div>`;
          }).join('')}
          <div id="vaultProgress" style="display:none" class="vault-prog"></div>
          <div class="vault-drop" id="vaultDrop" onclick="PegRoom.openUploadPicker()">
            <div>+ Drop decks, PDFs, financials, renders, video or ZIP files here \u2014 or <u>browse</u></div>
            <div class="vault-drop-sub">Private encrypted bucket \u00B7 Max 50 MB per file \u00B7 Short-lived signed links</div>
          </div>
          <input type="file" id="vaultFileInput" multiple style="display:none"
            accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.png,.jpg,.jpeg,.webp,.mp4,.mov,.zip"
            onchange="PegRoom.handleFileInput(this.files); this.value='';">
        </div>
      </div></div>`;
  }

  function wireVaultDropzone(){
    const dz = document.getElementById('vaultDrop');
    if(!dz || dz.dataset.wired) return;
    dz.dataset.wired = '1';
    ['dragenter','dragover'].forEach(ev => dz.addEventListener(ev, e => {
      e.preventDefault(); e.stopPropagation(); dz.classList.add('drag');
    }));
    ['dragleave','drop'].forEach(ev => dz.addEventListener(ev, e => {
      e.preventDefault(); e.stopPropagation(); dz.classList.remove('drag');
    }));
    dz.addEventListener('drop', e => {
      const files = e.dataTransfer && e.dataTransfer.files;
      if(files && files.length) handleFileInput(files);
    });
  }

  function refreshVaultUI(){
    const host = document.getElementById('vaultCard');
    if(host && CURRENT){
      host.innerHTML = vaultCard(CURRENT);
      wireVaultDropzone();
    }
  }

  function refreshParticipantsUI(){
    const host = document.getElementById('participantsCard');
    if(host && CURRENT){
      host.innerHTML = participantsCard(CURRENT);
    }
  }

  function setVaultProgress(msg){
    const el = document.getElementById('vaultProgress');
    if(!el) return;
    if(!msg){ el.style.display = 'none'; el.textContent = ''; return; }
    el.style.display = 'flex';
    el.textContent = msg;
  }

  function intelCard(d){
    const sigs = signals(d);
    return `<div class="card dark" style="border-color:rgba(58,143,232,0.22)">
      <div class="card-head" style="background:linear-gradient(135deg,var(--bg2),rgba(34,113,195,0.06))">
        <div class="card-title" style="display:flex;align-items:center;gap:8px"><span class="ai-avatar"><img src="/assets/brand/pegasus-symbol.svg" alt=""></span>Capital Intelligence</div></div>
      <div class="card-body">
        <div style="font-size:12px;color:var(--text2);line-height:1.65;margin-bottom:14px">The Match Engine quietly observes this workspace and surfaces alignment for you to act on \u2014 nothing is shared and no outreach happens without your direction.</div>
        ${sigs.map(s=>`<div class="gd-sig"><span class="gd-dot" style="color:${s[0]}"></span><div><div class="gd-sig-t">${s[1]}</div><div class="gd-sig-s">${s[2]}</div></div></div>`).join('')}
        <div class="gd-note" style="margin-top:10px">Signals describe alignment only. Pegasus does not recommend, broker, or guarantee introductions.</div>
      </div></div>`;
  }

  function participantsCard(d){
    const parts = (d.participants || []).filter(p => p.status !== 'revoked');
    const owner = isOwner(d);
    return `<div class="card"><div class="card-head"><div class="card-title">Participants</div>
        ${owner ? `<span class="link" onclick="PegRoom.openInviteModal()">+ Invite</span>` : ''}</div>
      <div class="card-body">
        ${parts.length ? parts.map(p=>{
          const nm = p.display_name || p.n || 'Member';
          const isRoomOwnerRow = d.owner_id && p.user_id === d.owner_id;
          const st = p.status || 'active';
          const ndaTag = d.require_nda && !isRoomOwnerRow
            ? (p.nda_accepted_at
                ? `<span class="party-st tag-g" title="NDA signed ${esc(ago(p.nda_accepted_at))}">NDA \u2713</span>`
                : `<span class="party-st tag-a" title="Awaiting NDA signature">NDA</span>`)
            : '';
          const actions = owner && !isRoomOwnerRow ? `
            ${st === 'invited' && p.invite_token ? `<button class="party-act" title="Copy invite link" onclick="PegRoom.copyParticipantLink('${esc(p.id||'')}')">Copy link</button>` : ''}
            <button class="party-act danger" title="Revoke access" onclick="PegRoom.revokeAccess('${esc(p.id||'')}')">\u2715</button>
          ` : '';
          return `<div class="party">
            <div class="msg-av" style="width:30px;height:30px;font-size:11px">${esc(initials(nm))}</div>
            <div class="party-meta">
              <div class="party-n">${esc(nm)}${isRoomOwnerRow?' <span style="font-size:9px;color:var(--text3);font-family:var(--mono)">(Owner)</span>':''}</div>
              <div class="party-r">${esc(p.role || p.r || 'participant')}</div>
            </div>
            <div class="party-right">
              ${ndaTag}
              <span class="party-st ${st==='active'?'tag-g':'tag-a'}">${esc(st)}</span>
              ${actions}
            </div>
          </div>`;
        }).join('') : '<div style="color:var(--text3);font-size:12px">Owner only. Invite aligned participants when ready.</div>'}
        <div class="compliance-note" style="margin-top:12px">Invitations are member-directed. Verify credentials independently before engaging.</div>
      </div></div>`;
  }

  function activityCard(d){
    const acts = d.activity || [];
    return `<div class="card"><div class="card-head"><div class="card-title">Activity</div></div>
      <div class="card-body">
        ${acts.length?acts.map(a=>`<div style="display:flex;gap:10px;align-items:flex-start;padding:9px 0;border-bottom:1px solid var(--border)"><div style="width:6px;height:6px;border-radius:50%;background:var(--blue);margin-top:6px;flex-shrink:0"></div><div><div style="font-size:11px;color:var(--text2);line-height:1.45">${esc(a.message||a.x||'')}</div><div style="font-size:9px;color:var(--text3);font-family:var(--mono);margin-top:2px">${ago(a.created_at)||esc(a.t||'')}</div></div></div>`).join(''):'<div style="color:var(--text3);font-size:12px">No activity yet.</div>'}
      </div></div>`;
  }

  /* ══════════════════════════════════════════════════════════════════════════
     MODALS — Invite Participant, NDA Settings, Document Preview
     ══════════════════════════════════════════════════════════════════════════ */
  function openInviteModal(){
    if(!CURRENT) return;
    if(!isOwner(CURRENT)){
      window.Pegasus.toast('\uD83D\uDD12','var(--amber-dim)','Owner only','Only the workspace owner can invite participants.');
      return;
    }
    INVITE_TAB = 'member';
    INVITE_SELECTED = null;
    const roleOpts = INVITE_ROLES.map(r=>`<option value="${esc(r)}">${esc(r)}</option>`).join('');
    const html = `
    <div class="ws-scrim" onclick="if(event.target===this)PegRoom.closeModal()">
      <div class="dr-modal">
        <div class="dr-modal-h">
          <div>
            <div class="ws-eyebrow">Protected Collaboration</div>
            <div class="dr-modal-t">Invite Participant</div>
            <div class="dr-modal-sub">Grant invite-only access to <b>${esc(CURRENT.name||'this workspace')}</b>.${CURRENT.require_nda?' Invited participants must accept the NDA before opening Vault files.':''}</div>
          </div>
          <button class="ws-x" style="position:static" onclick="PegRoom.closeModal()">\u2715</button>
        </div>

        <div class="dr-tabs">
          <button class="dr-tab on" id="invTabMember" onclick="PegRoom.setInviteTab('member')">Pegasus Member</button>
          <button class="dr-tab" id="invTabEmail" onclick="PegRoom.setInviteTab('email')">Invite by Email</button>
        </div>

        <div id="invPaneMember">
          <div class="field">
            <label class="label">Find a member by name, company or role</label>
            <input class="input" id="invSearch" placeholder="Type at least 2 characters\u2026" oninput="PegRoom.onInviteSearch(this.value)" autocomplete="off">
          </div>
          <div class="dr-results" id="invResults">
            <div style="font-size:11.5px;color:var(--text3);padding:6px 2px">Search registered Pegasus members to send an instant in-app + email invitation.</div>
          </div>
        </div>

        <div id="invPaneEmail" style="display:none">
          <div class="field">
            <label class="label">Email Address</label>
            <input class="input" type="email" id="invEmail" placeholder="partner@firm.com" autocomplete="off">
          </div>
          <div class="field">
            <label class="label">Full Name <span style="color:var(--text3)">(optional)</span></label>
            <input class="input" id="invName" placeholder="e.g. Jordan Reyes">
          </div>
        </div>

        <div class="field" style="margin-top:12px">
          <label class="label">Workspace Role</label>
          <select class="input" id="invRole">${roleOpts}</select>
        </div>
        <div class="field">
          <label class="label">Personal Note <span style="color:var(--text3)">(optional, included in email)</span></label>
          <textarea class="ws-textarea" style="min-height:64px" id="invNote" maxlength="400" placeholder="Context on why you\u2019re inviting them to review this opportunity."></textarea>
        </div>

        <div id="invErr" style="font-size:11px;font-family:var(--mono);color:var(--red);min-height:16px;margin-bottom:8px"></div>
        <div id="invResultBox" style="display:none"></div>

        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:12px">
          <button class="btn btn-ghost" onclick="PegRoom.closeModal()">Close</button>
          <button class="btn btn-pri" id="invSubmitBtn" onclick="PegRoom.submitInvite()">Send Invitation \u2192</button>
        </div>
      </div>
    </div>`;
    window.Pegasus.modal(html);
  }

  function setInviteTab(tab){
    INVITE_TAB = tab === 'email' ? 'email' : 'member';
    const tm = document.getElementById('invTabMember'), te = document.getElementById('invTabEmail');
    const pm = document.getElementById('invPaneMember'), pe = document.getElementById('invPaneEmail');
    if(tm) tm.classList.toggle('on', INVITE_TAB === 'member');
    if(te) te.classList.toggle('on', INVITE_TAB === 'email');
    if(pm) pm.style.display = INVITE_TAB === 'member' ? '' : 'none';
    if(pe) pe.style.display = INVITE_TAB === 'email' ? '' : 'none';
    const err = document.getElementById('invErr'); if(err) err.textContent = '';
  }

  function onInviteSearch(q){
    clearTimeout(INVITE_SEARCH_TIMER);
    const box = document.getElementById('invResults');
    const query = String(q || '').trim();
    if(query.length < 2){
      if(box) box.innerHTML = '<div style="font-size:11.5px;color:var(--text3);padding:6px 2px">Type at least 2 characters to search members.</div>';
      return;
    }
    if(box) box.innerHTML = '<div style="font-size:11.5px;color:var(--text3);padding:6px 2px">Searching\u2026</div>';
    INVITE_SEARCH_TIMER = setTimeout(async ()=>{
      try{
        const rows = await searchInvitees(CURRENT.id, query);
        const host = document.getElementById('invResults');
        if(!host) return;
        if(!rows.length){
          host.innerHTML = '<div style="font-size:11.5px;color:var(--text3);padding:6px 2px">No matching members found. Use the <b>Invite by Email</b> tab to invite anyone directly.</div>';
          return;
        }
        host.innerHTML = rows.map(m => `
          <div class="dr-res-item ${INVITE_SELECTED && INVITE_SELECTED.id===m.id ? 'on' : ''}" data-uid="${esc(m.id)}" onclick="PegRoom.selectInvitee('${esc(m.id)}','${esc((m.full_name||'Member').replace(/'/g,''))}')">
            <div class="msg-av" style="width:28px;height:28px;font-size:10px">${esc(initials(m.full_name||'M'))}</div>
            <div style="flex:1;min-width:0">
              <div style="font-size:12.5px;font-weight:500">${esc(m.full_name||'Member')}</div>
              <div style="font-size:10px;color:var(--text3);font-family:var(--mono)">${esc([m.role, m.company].filter(Boolean).join(' \u00B7 ') || 'Network Member')}</div>
            </div>
          </div>`).join('');
      }catch(e){
        const host = document.getElementById('invResults');
        if(host) host.innerHTML = '<div style="font-size:11px;color:var(--red);padding:6px 2px">'+esc((e&&e.message)||'Search unavailable')+'</div>';
      }
    }, 240);
  }

  function selectInvitee(uid, name){
    INVITE_SELECTED = { id: uid, name };
    document.querySelectorAll('#invResults .dr-res-item').forEach(el => {
      el.classList.toggle('on', el.dataset.uid === uid);
    });
    const err = document.getElementById('invErr'); if(err) err.textContent = '';
  }

  async function submitInvite(){
    const err = document.getElementById('invErr');
    const btn = document.getElementById('invSubmitBtn');
    const resBox = document.getElementById('invResultBox');
    const role = (document.getElementById('invRole')||{}).value || 'Capital Partner';
    const note = ((document.getElementById('invNote')||{}).value || '').trim();
    if(err) err.textContent = '';

    let payload = { roomId: CURRENT.id, role, note };
    if(INVITE_TAB === 'member'){
      if(!INVITE_SELECTED || !INVITE_SELECTED.id){
        if(err) err.textContent = 'Select a member from the search results, or switch to Invite by Email.';
        return;
      }
      payload.userId = INVITE_SELECTED.id;
      payload.displayName = INVITE_SELECTED.name;
    } else {
      const email = ((document.getElementById('invEmail')||{}).value || '').trim().toLowerCase();
      const name  = ((document.getElementById('invName')||{}).value || '').trim();
      if(!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)){
        if(err) err.textContent = 'Enter a valid email address.';
        return;
      }
      payload.email = email;
      payload.displayName = name || null;
    }

    if(btn){ btn.disabled = true; btn.textContent = 'Sending\u2026'; }
    try{
      const out = await sendParticipantInvite(payload);
      if(out.participant){
        const rest = (CURRENT.participants || []).filter(p => p.id !== out.participant.id);
        CURRENT.participants = [...rest, out.participant];
        refreshParticipantsUI();
      }
      window.Pegasus.toast('\u2709','var(--green-dim)','Invitation created', out.emailed ? 'Email sent + invite link ready' : 'Share the invite link below');
      if(resBox){
        resBox.style.display = '';
        resBox.innerHTML = `
          <div style="font-size:11.5px;color:var(--green);margin-top:8px">
            \u2713 ${out.emailed ? 'Invitation email sent.' : 'Invitation created.'} You can also copy the direct invite link:
          </div>
          <div class="dr-copy-box">
            <input id="invCopyUrl" readonly value="${esc(out.inviteUrl)}">
            <button class="btn btn-sm btn-ghost" onclick="PegRoom.copyText(document.getElementById('invCopyUrl').value)">Copy</button>
          </div>`;
      }
      if(btn){ btn.disabled = false; btn.textContent = 'Send Another \u2192'; }
    }catch(e){
      if(btn){ btn.disabled = false; btn.textContent = 'Send Invitation \u2192'; }
      let m = (e && e.message) || 'Could not send invitation.';
      if(/already_active_participant/i.test(m)) m = 'This person is already an active participant in the workspace.';
      if(/owner_already_in_room/i.test(m)) m = 'You are already the owner of this workspace.';
      if(err) err.textContent = m;
    }
  }

  function openNdaSettings(){
    if(!CURRENT || !isOwner(CURRENT)) return;
    const html = `
    <div class="ws-scrim" onclick="if(event.target===this)PegRoom.closeModal()">
      <div class="dr-modal">
        <div class="dr-modal-h">
          <div>
            <div class="ws-eyebrow">Workspace Protection</div>
            <div class="dr-modal-t">Confidentiality &amp; NDA Gate</div>
            <div class="dr-modal-sub">Require invited participants to electronically sign confidentiality terms before viewing or downloading Vault documents.</div>
          </div>
          <button class="ws-x" style="position:static" onclick="PegRoom.closeModal()">\u2715</button>
        </div>
        <label class="nda-check">
          <input type="checkbox" id="setNdaOn" ${CURRENT.require_nda?'checked':''}>
          <span><b>Require NDA signature before unlocking Document Vault</b> (enforced by server RLS &amp; Storage policies).</span>
        </label>
        <div class="field" style="margin-top:12px">
          <label class="label">Confidentiality Terms <span style="color:var(--text3)">(leave blank for standard Pegasus text)</span></label>
          <textarea class="ws-textarea" style="min-height:130px" id="setNdaText" placeholder="${esc(DEFAULT_NDA_TEXT)}">${esc(CURRENT.nda_text||'')}</textarea>
        </div>
        <div id="setNdaErr" style="font-size:11px;font-family:var(--mono);color:var(--red);min-height:16px"></div>
        <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:12px">
          <button class="btn btn-ghost" onclick="PegRoom.closeModal()">Cancel</button>
          <button class="btn btn-pri" id="setNdaBtn" onclick="PegRoom.submitNdaSettings()">Save Protection \u2192</button>
        </div>
      </div>
    </div>`;
    window.Pegasus.modal(html);
  }

  async function submitNdaSettings(){
    const on = !!(document.getElementById('setNdaOn')||{}).checked;
    const txt = ((document.getElementById('setNdaText')||{}).value || '').trim();
    const btn = document.getElementById('setNdaBtn');
    const err = document.getElementById('setNdaErr');
    if(btn){ btn.disabled = true; btn.textContent = 'Saving\u2026'; }
    try{
      await saveNdaSettings(CURRENT.id, on, txt);
      window.Pegasus.closeModal();
      window.Pegasus.toast('\uD83D\uDD12','var(--blue-dim)','Protection updated', on ? 'NDA gate enabled on Document Vault' : 'NDA gate disabled');
      mountWorkspace(CURRENT.id);
    }catch(e){
      if(btn){ btn.disabled = false; btn.textContent = 'Save Protection \u2192'; }
      if(err) err.textContent = (e && e.message) || 'Could not save NDA settings.';
    }
  }

  function openPreviewModal(doc, signedUrl, kind){
    const body = kind === 'image'
      ? `<img class="dr-preview-img" src="${esc(signedUrl)}" alt="${esc(doc.name)}">`
      : `<iframe class="dr-preview-frame" src="${esc(signedUrl)}" title="${esc(doc.name)}"></iframe>`;
    const html = `
    <div class="ws-scrim" onclick="if(event.target===this)PegRoom.closeModal()">
      <div class="dr-modal wide">
        <div class="dr-modal-h">
          <div style="min-width:0">
            <div class="ws-eyebrow">Secure Document Vault \u00B7 Signed Access</div>
            <div class="dr-modal-t" style="font-size:19px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(doc.name)}</div>
          </div>
          <div style="display:flex;gap:8px;flex-shrink:0">
            <a class="btn btn-sm btn-pri" href="${esc(signedUrl)}" target="_blank" rel="noopener noreferrer">Download \u2197</a>
            <button class="ws-x" style="position:static" onclick="PegRoom.closeModal()">\u2715</button>
          </div>
        </div>
        ${body}
      </div>
    </div>`;
    window.Pegasus.modal(html);
  }

  /* ══════════════════════════════════════════════════════════════════════════
     WORKSPACE INTERACTIONS
     ══════════════════════════════════════════════════════════════════════════ */
  function setKind(k){ COMPOSE_KIND=k;
    document.querySelectorAll('.collab-kinds .ck').forEach(e=>e.classList.toggle('on', e.dataset.k===k));
    const article={update:'an Update',introduction:'an Introduction',diligence:'a Diligence note',note:'a Note'}[k]||'an Update';
    const h=document.getElementById('composeHint'); if(h) h.textContent='Posting as '+article;
  }

  function setUploadCategory(cat){
    UPLOAD_CATEGORY = cat || 'diligence';
    document.querySelectorAll('#vaultCats .vc').forEach(el => el.classList.toggle('on', el.dataset.cat === UPLOAD_CATEGORY));
    const l = document.getElementById('vaultCatLabel'); if(l) l.textContent = lbl(UPLOAD_CATEGORY);
  }

  function openUploadPicker(){
    const inp = document.getElementById('vaultFileInput');
    if(inp) inp.click();
  }

  async function handleFileInput(files){
    if(!CURRENT || !files || !files.length) return;
    try{
      const docs = await uploadVaultFiles(CURRENT.id, files, UPLOAD_CATEGORY);
      setVaultProgress('');
      CURRENT.documents = [...docs, ...(CURRENT.documents || [])];
      refreshVaultUI();
      window.Pegasus.toast('\uD83D\uDD12','var(--green-dim)','Uploaded to Vault', docs.length === 1 ? docs[0].name : docs.length + ' files added');
    }catch(e){
      setVaultProgress('');
      console.error('[PegRoom] upload error:', e);
      window.Pegasus.toast('!','var(--red-dim)','Upload failed', (e && e.message) || 'Could not upload file');
    }
  }

  async function openDoc(docId){
    const doc = (CURRENT && CURRENT.documents || []).find(x => x.id === docId);
    if(!doc || !doc.storage_path) return;
    try{
      const url = await getSignedDocUrl(doc.storage_path);
      if(!url){
        window.Pegasus.toast('\uD83D\uDD12','var(--blue-dim)','Preview mode','Sign in to download files from the live Vault.');
        return;
      }
      const kind = isPreviewableMime(doc.mime_type, doc.name);
      if(kind){
        openPreviewModal(doc, url, kind);
      } else {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    }catch(e){
      console.error('[PegRoom] signed url failed:', e);
      window.Pegasus.toast('!','var(--red-dim)','Could not open file', (e && e.message) || 'Access denied or expired');
    }
  }

  async function deleteDoc(docId){
    const doc = (CURRENT && CURRENT.documents || []).find(x => x.id === docId);
    if(!doc) return;
    if(!window.confirm('Remove "' + (doc.name || 'this document') + '" from the Document Vault?')) return;
    try{
      await removeVaultDoc(docId);
      CURRENT.documents = (CURRENT.documents || []).filter(x => x.id !== docId);
      refreshVaultUI();
      window.Pegasus.toast('\u2713','var(--teal-dim)','Document removed', doc.name || '');
    }catch(e){
      console.error('[PegRoom] delete failed:', e);
      window.Pegasus.toast('!','var(--red-dim)','Could not remove', (e && e.message) || '');
    }
  }

  async function submitNda(){
    const nameEl = document.getElementById('ndaSignerName');
    const chkEl  = document.getElementById('ndaAgreeCheck');
    const errEl  = document.getElementById('ndaErr');
    const btnEl  = document.getElementById('ndaSignBtn');
    const signer = (nameEl && nameEl.value || '').trim();
    if(errEl) errEl.textContent = '';
    if(signer.length < 2){ if(errEl) errEl.textContent = 'Enter your full name to sign.'; return; }
    if(!chkEl || !chkEl.checked){ if(errEl) errEl.textContent = 'Please check the acknowledgment box to continue.'; return; }
    if(btnEl){ btnEl.disabled = true; btnEl.textContent = 'Recording signature\u2026'; }
    try{
      await signRoomNda(CURRENT.id, signer);
      window.Pegasus.toast('\u2713','var(--green-dim)','Confidentiality signed','Document Vault unlocked');
      mountWorkspace(CURRENT.id);
    }catch(e){
      if(btnEl){ btnEl.disabled = false; btnEl.textContent = 'Accept Confidentiality & Unlock Vault \u2192'; }
      if(errEl) errEl.textContent = (e && e.message) || 'Could not record NDA signature.';
    }
  }

  function copyParticipantLink(participantId){
    const p = (CURRENT && CURRENT.participants || []).find(x => x.id === participantId);
    if(!p || !p.invite_token) return;
    const url = buildLocalInviteUrl(CURRENT.id, p.invite_token, !p.user_id);
    copyText(url);
  }

  function copyText(text){
    if(!text) return;
    if(navigator && navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(text).then(
        ()=>window.Pegasus.toast('\u2713','var(--green-dim)','Copied','Invite link copied to clipboard'),
        ()=>window.prompt('Copy invite link:', text)
      );
    } else {
      window.prompt('Copy invite link:', text);
    }
  }

  async function revokeAccess(participantId){
    const p = (CURRENT && CURRENT.participants || []).find(x => x.id === participantId);
    if(!p) return;
    if(!window.confirm('Revoke workspace & Document Vault access for ' + (p.display_name || 'this participant') + '?')) return;
    try{
      await revokeParticipant(CURRENT.id, participantId);
      CURRENT.participants = (CURRENT.participants || []).filter(x => x.id !== participantId);
      refreshParticipantsUI();
      window.Pegasus.toast('\u2713','var(--teal-dim)','Access revoked', p.display_name || '');
    }catch(e){
      console.error('[PegRoom] revoke failed:', e);
      window.Pegasus.toast('!','var(--red-dim)','Could not revoke', (e && e.message) || '');
    }
  }

  async function send(){
    const ta=document.getElementById('composeBody'); const body=(ta&&ta.value||'').trim();
    if(!body){ if(ta) ta.focus(); return; }
    try{
      const m=await postMessage(CURRENT.id, COMPOSE_KIND, body);
      CURRENT.messages=[...(CURRENT.messages||[]), {...m, author_name:m.author_name||currentMember().name}];
      if(ta) ta.value=''; renderThread(CURRENT);
      window.Pegasus.toast('\u2713','var(--green-dim)','Posted', lbl(COMPOSE_KIND));
    }catch(e){ console.error(e); window.Pegasus.toast('!','var(--red-dim)','Could not post', (e&&e.message)||''); }
  }
  async function requestIntro(){
    const ta=document.getElementById('composeBody'); const note=(ta&&ta.value||'').trim();
    try{
      const m=await requestIntroduction(CURRENT.id, note);
      CURRENT.messages=[...(CURRENT.messages||[]), {...m, author_name:currentMember().name, kind:'introduction'}];
      if(ta) ta.value=''; renderThread(CURRENT);
      window.Pegasus.toast('\u25C8','var(--teal-dim)','Introduction requested','Member-directed \u00B7 forwarded for review');
    }catch(e){ console.error(e); window.Pegasus.toast('!','var(--red-dim)','Could not send', (e&&e.message)||''); }
  }
  async function advance(){
    try{
      const d=await A.advanceDealRoom(CURRENT.id);
      window.Pegasus.toast('\u27F3','var(--teal-dim)','Workflow advanced', lbl(d.workflow_state));
      setTimeout(()=>mountWorkspace(CURRENT.id), 400);
    }catch(e){ window.Pegasus.toast('!','var(--red-dim)','Could not advance',(e&&e.message)||''); }
  }
  async function cycleVis(){
    const order=VIS_ORDER; const cur=CURRENT.visibility||'invite_only';
    const next=order[(order.indexOf(cur)+1)%order.length];
    try{ await setVisibility(CURRENT.id, next); CURRENT.visibility=next;
      window.Pegasus.toast('\u25C9','var(--blue-dim)','Visibility updated', VIS[next].name);
      mountWorkspace(CURRENT.id);
    }catch(e){ window.Pegasus.toast('!','var(--red-dim)','Could not update',(e&&e.message)||''); }
  }

  /* ── Public API ─────────────────────────────────────────────────────────── */
  window.PegRoom = {
    VIS, VIS_ORDER, BUCKET, MAX_FILE_BYTES, DEFAULT_NDA_TEXT,
    // creation
    launchCreate, closeCreate, pickVis, toggleDraftNda, submitCreate,
    // workspace
    mountWorkspace, setKind, send, requestIntro, advance, cycleVis,
    // vault
    setUploadCategory, openUploadPicker, handleFileInput, openDoc, deleteDoc,
    // invites & NDA
    openInviteModal, setInviteTab, onInviteSearch, selectInvitee, submitInvite,
    copyParticipantLink, copyText, revokeAccess,
    openNdaSettings, submitNdaSettings, submitNda,
    closeModal: ()=> window.Pegasus.closeModal(),
    // backward-compatible aliases (no longer stubs)
    uploadHint: openUploadPicker,
    inviteHint: openInviteModal,
    // pure helpers & data (exposed for reuse/testing)
    sanitizeFilename, formatBytes, validateUploadFile, isPreviewableMime, buildLocalInviteUrl,
    createWorkspace, getRoom, postMessage, requestIntroduction, setVisibility,
    uploadVaultFiles, getSignedDocUrl, removeVaultDoc, searchInvitees,
    sendParticipantInvite, revokeParticipant, signRoomNda, saveNdaSettings,
  };
})();
