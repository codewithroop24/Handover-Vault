/* Handover Vault local MVP. Demo data persists in browser localStorage. */
const STORAGE_KEY = 'handover-vault-demo-v1';
const seed = [
  {id:'HV-2401',title:'Annual Tech Fest 2026',teamName:'Robotics Club',fromName:'Outgoing President',toName:'Incoming President',dueDate:'2026-12-20',summary:'Venue coordination is complete. Sponsor artwork is still pending. The supplier contact list and event-day checklist are in the shared club drive.',tasks:[{text:'Collect final sponsor logos',done:false},{text:'Confirm volunteer shift roster',done:false},{text:'Archive event photographs',done:true}],status:'SENT',createdAt:'2026-12-11T09:30:00.000Z'},
  {id:'HV-2402',title:'Autonomous Rover Project',teamName:'Robotics Club',fromName:'Project Lead',toName:'New Project Lead',dueDate:'2026-12-18',summary:'Prototype is functional. Review the calibration notes before the next field test. The wheel encoder occasionally needs recalibration.',tasks:[{text:'Review calibration notes',done:false},{text:'Run battery endurance test',done:false}],status:'RECEIVED',createdAt:'2026-12-10T12:00:00.000Z'}
];
let handovers = load();
let activeView = 'overview';
const $ = (id) => document.getElementById(id);
function load(){try{const v=JSON.parse(localStorage.getItem(STORAGE_KEY));return Array.isArray(v)?v:seed.map(x=>({...x,tasks:x.tasks.map(t=>({...t}))}));}catch{return seed.map(x=>({...x,tasks:x.tasks.map(t=>({...t}))}));}}
function persist(){localStorage.setItem(STORAGE_KEY,JSON.stringify(handovers));render();}
function escapeHtml(s=''){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function statusLabel(s){return ({DRAFT:'Draft',SENT:'Sent',RECEIVED:'Received',ACCEPTED:'Accepted'})[s]||s;}
function toast(msg){const el=$('toast');el.textContent=msg;el.classList.add('show');setTimeout(()=>el.classList.remove('show'),2200);}
function card(h){const open=h.tasks.filter(t=>!t.done).length;return `<article class="handover-item"><div><h3>${escapeHtml(h.title)}</h3><div class="handover-meta">${escapeHtml(h.teamName)} · ${escapeHtml(h.fromName)} → ${escapeHtml(h.toName)} · ${open} open task(s)</div></div><span class="status ${h.status.toLowerCase()}">${statusLabel(h.status)}</span><div class="item-actions"><button class="small-button" data-action="view" data-id="${h.id}">Open details</button>${h.status==='DRAFT'?`<button class="small-button" data-action="send" data-id="${h.id}">Mark sent</button>`:''}${h.status==='SENT'?`<button class="small-button" data-action="receive" data-id="${h.id}">Mark received</button>`:''}${h.status==='RECEIVED'?`<button class="small-button" data-action="accept" data-id="${h.id}">Accept handover</button>`:''}</div></article>`;}
function render(){
  $('stat-total').textContent=handovers.length;
  $('stat-pending').textContent=handovers.filter(h=>h.status==='SENT'||h.status==='RECEIVED').length;
  $('stat-tasks').textContent=handovers.reduce((n,h)=>n+h.tasks.filter(t=>!t.done).length,0);
  const sorted=[...handovers].sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  $('recent-list').innerHTML=sorted.slice(0,4).map(card).join('')||'<p class="muted">No handovers yet. Create your first one.</p>';
  const q=($('search-input')?.value||'').toLowerCase();
  $('all-list').innerHTML=sorted.filter(h=>[h.title,h.teamName,h.fromName,h.toName].join(' ').toLowerCase().includes(q)).map(card).join('')||'<p class="muted">No matching handovers.</p>';
  const tasks=[];sorted.forEach(h=>h.tasks.forEach((t,i)=>{if(!t.done)tasks.push({h,t,i});}));
  $('task-list').innerHTML=tasks.map(({h,t,i})=>`<label class="task-row"><input type="checkbox" data-action="task" data-id="${h.id}" data-index="${i}"><span>${escapeHtml(t.text)}<span class="task-sub">${escapeHtml(h.title)} · ${escapeHtml(h.toName)}</span></span></label>`).join('')||'<p class="muted">All carried-forward tasks are complete.</p>';
}
function showView(view){activeView=view;['overview','handovers','tasks'].forEach(v=>$(v+'-view').classList.toggle('hidden',v!==view));document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===view));$('page-title').textContent=view==='overview'?'Overview':view==='handovers'?'All handovers':'Open tasks';render();}
function openDetail(id){const h=handovers.find(x=>x.id===id);if(!h)return;$('detail-content').innerHTML=`<div class="modal-heading"><div><p class="eyebrow">${escapeHtml(h.teamName)}</p><h2>${escapeHtml(h.title)}</h2></div><span class="status ${h.status.toLowerCase()}">${statusLabel(h.status)}</span></div><p class="detail-body">${escapeHtml(h.summary)}</p><p><strong>Outgoing:</strong> ${escapeHtml(h.fromName)}<br><strong>Successor:</strong> ${escapeHtml(h.toName)}<br><strong>Due:</strong> ${escapeHtml(h.dueDate||'Not set')}</p><h3>Carry-forward tasks</h3>${h.tasks.map(t=>`<p>${t.done?'✓':'○'} ${escapeHtml(t.text)}</p>`).join('')||'<p class="muted">No tasks listed.</p>'}`;$('detail-dialog').showModal();}
function updateStatus(id,status){const h=handovers.find(x=>x.id===id);if(!h)return;h.status=status;persist();toast(`Handover marked ${statusLabel(status).toLowerCase()}.`);}
document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>showView(b.dataset.view)));
$('new-handover-button').addEventListener('click',()=>$('create-dialog').showModal());
$('close-dialog').addEventListener('click',()=>$('create-dialog').close());$('cancel-create').addEventListener('click',()=>$('create-dialog').close());
$('close-detail').addEventListener('click',()=>$('detail-dialog').close());
$('search-input').addEventListener('input',render);
$('create-form').addEventListener('submit',e=>{e.preventDefault();const f=new FormData(e.currentTarget);const tasks=String(f.get('tasks')||'').split(/\r?\n/).map(x=>x.trim()).filter(Boolean).map(text=>({text,done:false}));const h={id:'HV-'+Date.now().toString().slice(-7),title:String(f.get('title')).trim(),teamName:String(f.get('teamName')).trim(),fromName:String(f.get('fromName')).trim(),toName:String(f.get('toName')).trim(),dueDate:String(f.get('dueDate')||''),summary:String(f.get('summary')).trim(),tasks,status:'DRAFT',createdAt:new Date().toISOString()};handovers.push(h);persist();e.currentTarget.reset();$('create-dialog').close();showView('overview');toast('Handover saved as draft.');});
document.addEventListener('click',e=>{const b=e.target.closest('[data-action]');if(!b)return;const {action,id}=b.dataset;if(action==='view')openDetail(id);if(action==='send')updateStatus(id,'SENT');if(action==='receive')updateStatus(id,'RECEIVED');if(action==='accept')updateStatus(id,'ACCEPTED');});
document.addEventListener('change',e=>{const t=e.target;if(t.dataset.action!=='task')return;const h=handovers.find(x=>x.id===t.dataset.id);if(!h)return;const open=h.tasks.filter(x=>!x.done);const item=open[Number(t.dataset.index)];if(item)item.done=t.checked;persist();});
render();
