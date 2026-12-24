'use strict';
const $=id=>document.getElementById(id), val=id=>$(id).value.trim(), set=(id,v)=>$(id).value=v??'', show=(id,on=true)=>$(id).hidden=!on;
const families={'Masas y frescos':[7,3],'Bollería industrial':[15,7],'Lácteos y refrigerados':[10,5],'Carnes y pescados':[5,2],'Frutas y verduras envasadas':[5,2],'Charcutería y quesos':[10,5],'Alimentación seca':[15,7],'Conservas y bebidas':[30,10],'Congelados':[30,10],'Otros':[15,7]};
let db, profile=null, products=[], lots=[], people=[], product=null, editingProduct=null, editingLot=null, registering=false, scanner=null, scanning=false, scanBusy=false, view='home', filter='alerts', sizes={home:40,catalog:40,history:40}, loading=false, sessionVersion=0, currentUserId=null;
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function message(t,err=false){$('message').textContent=t; $('message').className=err?'error':'';show('message',!!t);}
function fail(e){message(e?.message||String(e),true);}
async function busy(button,fn){if(button.disabled)return;button.disabled=true;try{await fn();}catch(e){fail(e);}finally{button.disabled=false;}}
function check(r){if(r.error)throw r.error;return r.data;}
async function rpc(name,args){return check(await db.rpc(name,args));}
function todayISO(){const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
function days(date){return Math.round((Date.parse(date+'T00:00:00Z')-Date.parse(todayISO()+'T00:00:00Z'))/86400000);}
function formatDate(s){if(!s)return '';return s.slice(0,10).split('-').reverse().join('/');}
function state(l){let d=days(l.expires),p=l.products;return d<0?['red','Caducado']:d===0?['red','Caduca hoy']:d<=p.urgent_days?['orange','Urgente']:d<=p.warn_days?['amber','Próxima caducidad']:['green','En plazo'];}
function byDate(a,b){return a.expires.localeCompare(b.expires)||a.products.name.localeCompare(b.products.name,'es');}
function includes(p,q){return [p.name,p.ean,p.internal_code,p.family].some(v=>String(v||'').toLocaleLowerCase('es').includes(q.toLocaleLowerCase('es')));}
async function paged(table,select='*',status){let out=[],i=0;for(;;){let q=db.from(table).select(select).order('id').range(i,i+199);if(status)q=q.eq('status',status);let rows=check(await q);out.push(...rows);if(rows.length<200)return out;i+=200;}}
function populateFamilies(id){$(id).innerHTML=Object.keys(families).map(f=>`<option>${esc(f)}</option>`).join('');}
function defaults(prefix=''){const f=val(prefix+'family'), d=families[f]||[15,7];set(prefix+'warn',d[0]);set(prefix+'urgent',d[1]);}
const historySelected = new Set();
function setup(){setupHistoryControls();populateFamilies('family');populateFamilies('efamily');defaults();$('family').onchange=()=>defaults();$('efamily').onchange=()=>defaults('e');
 $('switchAuth').onclick=()=>{registering=!registering;show('nameLabel',registering);$('userName').required=registering;$('authSubmit').textContent=registering?'Solicitar acceso':'Entrar';$('switchAuth').textContent=registering?'Ya tengo cuenta':'Crear una cuenta';$('password').autocomplete=registering?'new-password':'current-password';message('');};
 $('authForm').onsubmit=e=>{e.preventDefault();busy($('authSubmit'),async()=>{message('');if(registering){const r=check(await db.auth.signUp({email:val('email'),password:$('password').value,options:{data:{name:val('userName')}}}));if(!r.session){message('Cuenta creada. Confirma el correo si está habilitado y después entra.');return;}}else check(await db.auth.signInWithPassword({email:val('email'),password:$('password').value}));$('password').value='';await session();});};
 $('logout').onclick=()=>busy($('logout'),async()=>{await stopCamera();check(await db.auth.signOut());profile=null;products=[];lots=[];people=[];historySelected.clear();resetAdd();await session();message('Sesión cerrada.');});
 $('checkAccess').onclick=()=>busy($('checkAccess'),session);$('refresh').onclick=()=>busy($('refresh'),reload);
 $('nav').onclick=e=>{const b=e.target.closest('[data-view]');if(b)navigate(b.dataset.view);};$('quickAdd').onclick=()=>navigate('add');
 $('scan').onclick=()=>busy($('scan'),startCamera);$('stopScan').onclick=()=>stopCamera();$('lookupEan').onclick=()=>busy($('lookupEan'),()=>lookup('ean'));$('lookupInternal').onclick=()=>busy($('lookupInternal'),()=>lookup('internal_code'));$('lookupCode').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('lookupEan').click();}};
 $('lotForm').onsubmit=e=>{e.preventDefault();busy($('saveLot'),saveLot);};$('resetAdd').onclick=resetAdd;
 $('stats').onclick=e=>{let b=e.target.closest('[data-filter]');if(b){filter=b.dataset.filter;sizes.home=40;renderHome();}};$('allLots').onclick=()=>{filter=filter==='all'?'alerts':'all';sizes.home=40;renderHome();};
 for(const [id,key,render] of [['homeSearch','home',renderHome],['catalogSearch','catalog',renderCatalog],['historySearch','history',renderHistory]]){$(id).oninput=()=>{sizes[key]=40;render();};$(key+'More').onclick=()=>{sizes[key]+=40;render();};}
 $('lotList').onclick=e=>{let b=e.target.closest('[data-action]');if(!b)return;let l=lots.find(x=>x.id===b.dataset.id);if(!l)return;if(b.dataset.action==='edit'){editingLot=l.id;set('editDate',l.expires);set('editQty',l.qty);$('lotDialog').showModal();}else busy(b,async()=>{let action=b.dataset.action;if(!confirm('¿Confirmas cerrar este lote de '+l.products.name+' ('+l.qty+' ud.)?'))return;await rpc('close_lot',{p_id:l.id,p_status:action});await reload();message('Lote trabajado. Guardado en el historial.');});};
 $('cancelLot').onclick=()=>$('lotDialog').close();$('editLotForm').onsubmit=e=>{e.preventDefault();busy(e.submitter||$('editLotForm').querySelector('.primary'),async()=>{await rpc('edit_lot',{p_id:editingLot,p_date:val('editDate'),p_qty:Number(val('editQty'))});$('lotDialog').close();await reload();message('Lote actualizado.');});};
 $('catalogList').onclick=e=>{let b=e.target.closest('[data-product]');if(!b)return;let p=products.find(x=>x.id===b.dataset.product);if(!p)return;if(b.dataset.mode==='add'){navigate('add');set('lookupCode',p.ean||p.internal_code);fillProduct(p);return;}editingProduct=p.id;set('eean',p.ean);set('ecode',p.internal_code);set('ename',p.name);set('efamily',p.family);set('ewarn',p.warn_days);set('eurgent',p.urgent_days);show('editProductForm');$('editProductForm').scrollIntoView({behavior:'smooth'});};
 $('cancelEditProduct').onclick=()=>show('editProductForm',false);$('editProductForm').onsubmit=e=>{e.preventDefault();busy(e.submitter||$('editProductForm').querySelector('.primary'),async()=>{if(!val('eean')&&!val('ecode'))throw Error('Introduce algún código.');if(Number(val('eurgent'))>Number(val('ewarn')))throw Error('El urgente debe ser menor o igual al aviso.');await rpc('edit_product',{p_id:editingProduct,p_ean:val('eean'),p_code:val('ecode'),p_name:val('ename'),p_family:val('efamily'),p_warn:Number(val('ewarn')),p_urgent:Number(val('eurgent'))});show('editProductForm',false);await reload();message('Ficha actualizada.');});};
 $('userList').onclick=e=>{let b=e.target.closest('[data-user]');if(b)busy(b,async()=>{if(!confirm('¿Confirmas cambiar este acceso?'))return;await rpc('set_user_status',{p_id:b.dataset.user,p_status:b.dataset.status});await reload();message('Permiso actualizado.');});};$('export').onclick=exportCSV;
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&profile)reload().catch(fail);else if(document.visibilityState==='hidden')stopCamera();});window.addEventListener('online',()=>{if(profile)reload().catch(fail);});setInterval(()=>{if(profile&&document.visibilityState==='visible')renderHome();},60000);
}
function resetAccountView(){
 profile=null;products=[];lots=[];people=[];product=null;editingProduct=null;editingLot=null;historySelected.clear();filter='alerts';sizes={home:40,catalog:40,history:40};
 show('app',false);show('adminNav',false);show('editProductForm',false);show('historyControls',false);
 if($('lotDialog').open)$('lotDialog').close();
 for(const id of ['stats','lotList','catalogList','historyList','userList'])$(id).replaceChildren();
 for(const id of ['homeSearch','catalogSearch','historySearch'])set(id,'');
 $('editProductForm').reset();$('editLotForm').reset();resetAdd();$('productHeading').textContent='2. Ficha del artículo';
}
async function session(){
 const version=++sessionVersion;loading=false;resetAccountView();stopCamera().catch(()=>{});
 const {session:s}=check(await db.auth.getSession());if(version!==sessionVersion)return;
 currentUserId=s?.user.id||null;
 show('logout',!!s);show('auth',!s);show('waiting',false);if(!s)return;
 let p=check(await db.from('profiles').select('*').eq('id',s.user.id).single());if(version!==sessionVersion)return;
 if(p.status!=='approved'){$('waitingTitle').textContent=p.status==='pending'?'Solicitud pendiente':'Acceso no autorizado';$('waitingText').textContent=p.status==='pending'?'El administrador debe aprobar tu cuenta. Vuelve a comprobar el acceso después.':'Contacta con el administrador de la aplicación.';show('waiting');return;}
 profile=p;show('adminNav',p.role==='admin');$('greeting').textContent='Trabajo de hoy';navigate('home');await reload();if(version===sessionVersion&&profile)show('app');
}
async function reload(){
 if(!profile||loading)return;const version=sessionVersion, userId=profile.id;loading=true;
 try{
  let fresh=check(await db.from('profiles').select('*').eq('id',userId).single());if(version!==sessionVersion)return;
  if(fresh.status!=='approved'){await session();return;}
  profile=fresh;
  const results=await Promise.all([paged('products'),paged('lots','*,products(*)'),profile.role==='admin'?paged('profiles'):Promise.resolve([])]);
  if(version!==sessionVersion||profile?.id!==userId)return;
  products=results[0];lots=results[1].filter(l=>l.products);people=results[2];
  renderHome();renderCatalog();renderHistory();renderUsers();
 }finally{if(version===sessionVersion)loading=false;}
}
function navigate(v){if(v==='admin'&&profile?.role!=='admin')return;if(view==='add'&&v!=='add')stopCamera();view=v;document.querySelectorAll('.view').forEach(x=>x.hidden=x.id!==v);document.querySelectorAll('[data-view]').forEach(x=>x.classList.toggle('selected',x.dataset.view===v));}
function renderHome(){if(!profile)return;$('today').textContent=new Date().toLocaleDateString('es-ES',{weekday:'long',day:'numeric',month:'long',year:'numeric'});let pending=lots.filter(l=>l.status==='pending'),counts={red:0,orange:0,amber:0,soon15:0};for(let l of pending){let s=state(l)[0];if(s in counts)counts[s]++;if(days(l.expires)>=0&&days(l.expires)<=15)counts.soon15++;}const labels=[['red','Caducados / hoy','red'],['orange','Urgentes','orange'],['amber','Próximos por familia','amber'],['soon15','En 15 días','green']];$('stats').innerHTML=labels.map(([k,t,c])=>`<button class="stat ${c} ${filter===k?'on':''}" data-filter="${k}"><small>${t}</small><b>${counts[k]}</b></button>`).join('');let list=pending.filter(l=>{let s=state(l)[0],d=days(l.expires);return (filter==='all'||(filter==='alerts'&&s!=='green')||(filter==='soon15'&&d>=0&&d<=15)||s===filter)&&includes(l.products,val('homeSearch'));}).sort(byDate);$('listTitle').textContent=({all:'Todos los lotes pendientes',alerts:'Avisos de hoy',red:'Caducados y caducan hoy',orange:'Urgentes',amber:'Próximos por familia',soon15:'Caducan en los próximos 15 días'})[filter];$('allLots').textContent=filter==='all'?'Solo avisos':'Ver todos';$('lotList').innerHTML=list.slice(0,sizes.home).map(l=>lotCard(l,true)).join('')||'<p class="panel">No hay lotes en este listado.</p>';show('homeMore',list.length>sizes.home);}
function lotCard(l,active){let p=l.products,d=days(l.expires),[c,label]=state(l);let rel=d<0?'Hace '+(-d)+' día(s)':d===0?'Hoy':'En '+d+' día(s)';let closed={retired:'Retirado',sold:'Vendido',resolved:'Trabajado'}[l.status];return `<article class="card"><span class="badge ${active?c:''}">${active?label:closed}</span><h3>${esc(p.name)}</h3><p>${esc(p.family)} · ${esc(p.ean||p.internal_code)}<br>Caducidad: <b>${formatDate(l.expires)}</b> ${active?'· '+rel:''}<br>Cantidad: <b>${l.qty} ud.</b>${active?'':' · Cerrado '+formatDate(l.closed_at)}</p>${active?`<div class="actions"><button class="ghost" data-action="edit" data-id="${l.id}">Editar</button><button class="ghost danger" data-action="retired" data-id="${l.id}">Retirado</button><button class="ghost" data-action="sold" data-id="${l.id}">Vendido</button><button class="ghost" data-action="resolved" data-id="${l.id}">Trabajado</button></div>`:''}</article>`;}
function renderCatalog(){let list=products.filter(p=>includes(p,val('catalogSearch'))).sort((a,b)=>a.name.localeCompare(b.name,'es'));$('catalogList').innerHTML=list.slice(0,sizes.catalog).map(p=>`<article class="card"><h3>${esc(p.name)}</h3><p>${esc(p.family)} · EAN: ${esc(p.ean||'—')} · Interno: ${esc(p.internal_code||'—')}<br>Aviso ${p.warn_days} días · Urgente ${p.urgent_days} días</p><div class="actions"><button class="ghost" data-product="${p.id}" data-mode="add">Añadir lote</button><button class="ghost" data-product="${p.id}" data-mode="edit">Editar ficha</button></div></article>`).join('')||'<p class="panel">Aún no hay artículos.</p>';show('catalogMore',list.length>sizes.catalog);}
function historyMatches(){return lots.filter(l=>l.status!=='pending'&&includes(l.products,val('historySearch'))).sort((a,b)=>String(b.closed_at).localeCompare(String(a.closed_at)));}
function setupHistoryControls(){
 const box=document.createElement('div');
 box.id='historyControls';
 box.className='panel';
 box.innerHTML='<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><label style="display:flex;align-items:center;gap:8px;flex:1;margin:0"><input id="historySelectAll" type="checkbox" style="width:20px;min-height:20px;height:20px;margin:0;flex:none"> <span id="historySelectLabel">Seleccionar todos</span></label><button type="button" class="ghost" id="historyDelete" style="color:#b42318;border-color:#efb9b4">Borrar seleccionados</button></div><p class="hint" id="historySelectionNote" style="margin:8px 0 0"></p>';
 $('historyList').before(box);
 $('historySelectAll').onchange=e=>{const list=historyMatches();if(e.target.checked)list.forEach(l=>historySelected.add(l.id));else historySelected.clear();renderHistory();};
 $('historyDelete').onclick=async()=>{await busy($('historyDelete'),()=>deleteHistory([...historySelected]));updateHistoryControls(historyMatches());};
 $('historyList').addEventListener('change',e=>{const id=e.target.dataset.historySelect;if(!id)return;if(e.target.checked)historySelected.add(id);else historySelected.delete(id);updateHistoryControls(historyMatches());});
 $('historyList').addEventListener('click',e=>{const b=e.target.closest('[data-history-delete]');if(b)busy(b,()=>deleteHistory([b.dataset.historyDelete]));});
}
function updateHistoryControls(list){
 const count=historySelected.size, all=$('historySelectAll');
 all.checked=!!list.length&&count===list.length;
 all.indeterminate=count>0&&count<list.length;
 $('historySelectLabel').textContent='Seleccionar todos ('+list.length+')';
 $('historyDelete').disabled=count===0;
 $('historyDelete').textContent='Borrar seleccionados ('+count+')';
 $('historySelectionNote').textContent=count?'Se eliminarán los lotes seleccionados de tu historial de forma permanente.':'Selecciona las líneas que quieras borrar. Los productos pendientes y el catálogo no se modifican.';
 show('historyControls',!!list.length);
}
function historyCard(l){
 const controls='<div class="actions" style="margin-top:12px;border-top:1px solid #dce7df;padding-top:10px;justify-content:space-between"><label style="display:flex;align-items:center;gap:8px;margin:0"><input type="checkbox" data-history-select="'+esc(l.id)+'" '+(historySelected.has(l.id)?'checked':'')+' style="width:20px;min-height:20px;height:20px;margin:0"> Seleccionar</label><button class="ghost danger" type="button" data-history-delete="'+esc(l.id)+'">Borrar</button></div>';
 return lotCard(l,false).replace(/<\/article>$/,controls+'</article>');
}
function renderHistory(){
 const list=historyMatches(), valid=new Set(list.map(l=>l.id));
 for(const id of historySelected)if(!valid.has(id))historySelected.delete(id);
 $('historyList').innerHTML=list.slice(0,sizes.history).map(historyCard).join('')||'<p class="panel">No hay lotes trabajados.</p>';
 show('historyMore',list.length>sizes.history);
 updateHistoryControls(list);
}
async function deleteHistory(ids){
 if(!ids.length)return;
 if(!confirm('¿Borrar definitivamente '+ids.length+' lote(s) del historial? Desaparecerán únicamente de tu historial. El catálogo y las caducidades pendientes no se borran. Puedes cancelar y exportar el CSV antes.'))return;
 // La base de datos comprueba la autorización, el propietario y que los lotes estén cerrados.
 const count=await rpc('delete_history',{p_ids:ids});
 for(const id of ids)historySelected.delete(id);
 const deleted=new Set(ids);
 lots=lots.filter(l=>l.status==='pending'||!deleted.has(l.id));
 renderHistory();
 await reload();
 message('Historial actualizado: '+count+' lote(s) borrado(s).');
}
function renderUsers(){if(profile?.role!=='admin')return;let labels={pending:'Pendiente',approved:'Autorizado',disabled:'Desactivado',rejected:'Rechazado'};$('userList').innerHTML=people.sort((a,b)=>Number(b.status==='pending')-Number(a.status==='pending')||a.email.localeCompare(b.email)).map(p=>`<article class="card"><span class="badge ${p.status==='pending'?'amber':''}">${labels[p.status]}${p.role==='admin'?' · Administrador':''}</span><h3>${esc(p.name||p.email)}</h3><p>${esc(p.email)}</p>${p.role==='worker'?`<div class="actions">${p.status!=='approved'?`<button class="primary" data-user="${p.id}" data-status="approved">Autorizar</button>`:`<button class="ghost danger" data-user="${p.id}" data-status="disabled">Desactivar</button>`}${p.status==='pending'?`<button class="ghost danger" data-user="${p.id}" data-status="rejected">Rechazar</button>`:''}</div>`:''}</article>`).join('');}
function resetAdd(){product=null;$('lotForm').reset();defaults();set('qty',1);set('lookupCode','');show('lotForm',false);show('productFields');$('foundText').textContent='Busca el código antes de registrar.';}
function fillProduct(p){product=p;$('lotForm').reset();set('qty',1);set('ean',p.ean);set('internal',p.internal_code);set('pname',p.name);set('family',p.family);set('warn',p.warn_days);set('urgent',p.urgent_days);show('productFields',false);$('productHeading').textContent=p.name;$('foundText').innerHTML = '<strong style="color:#00843d;font-size:15px">✓ Artículo reconocido</strong><br><span style="display:inline-block;margin-top:8px;font-size:15px;color:#151b17"><b>Descripción:</b> '+esc(p.name)+'<br><b>Código interno:</b> '+esc(p.internal_code||'No registrado')+'<br><b>EAN:</b> '+esc(p.ean||'No registrado')+'<br><b>Familia:</b> '+esc(p.family)+'</span><br><span style="display:inline-block;margin-top:8px">Comprueba los datos e introduce fecha y cantidad.</span>';show('lotForm');}
async function lookup(field){const version=sessionVersion;let code=val('lookupCode');if(!code)throw Error('Introduce un código primero.');if(field==='ean'&&!/^\d{8,14}$/.test(code))throw Error('EAN no válido. Si es código interno, pulsa Buscar interno.');let p=check(await db.from('products').select('*').eq(field,code).maybeSingle());if(version!==sessionVersion)return;if(p){fillProduct(p);return;}product=null;$('lotForm').reset();defaults();set('qty',1);set(field==='ean'?'ean':'internal',code);$('productHeading').textContent='2. Nuevo artículo';$('foundText').textContent='Nuevo código. Completa la ficha una sola vez.';show('productFields');show('lotForm');}
async function saveLot(){if(!val('ean')&&!val('internal'))throw Error('Introduce un EAN o código interno.');if(Number(val('urgent'))>Number(val('warn')))throw Error('El urgente debe ser menor o igual al aviso.');if(days(val('expires'))<0&&!confirm('La fecha ya ha pasado. ¿Registrar como caducado?'))return;await rpc('save_lot',{p_product:product?.id||null,p_ean:val('ean'),p_code:val('internal'),p_name:val('pname'),p_family:val('family'),p_warn:Number(val('warn')),p_urgent:Number(val('urgent')),p_date:val('expires'),p_qty:Number(val('qty'))});resetAdd();message('Lote guardado. Puedes escanear el siguiente.');await reload();}
async function startCamera(){if(scanning||scanBusy)return;if(!window.Html5Qrcode)throw Error('No se pudo cargar el lector. Introduce el código a mano.');scanBusy=true;show('cameraBox');try{let f=Html5QrcodeSupportedFormats;scanner=new Html5Qrcode('reader',{formatsToSupport:[f.EAN_13,f.EAN_8,f.UPC_A,f.UPC_E]});await scanner.start({facingMode:'environment'},{fps:10,qrbox:(w,h)=>({width:Math.floor(w*.85),height:Math.floor(Math.min(h*.6,w*.35))})},async code=>{if(!scanning)return;scanning=false;try{await stopCamera(true);set('lookupCode',code);await lookup('ean');}catch(e){fail(e);}},()=>{});scanning=true;}catch(e){show('cameraBox',false);scanner=null;throw Error('No se pudo abrir la cámara. Revisa los permisos o introduce el código a mano.');}finally{scanBusy=false;}}
async function stopCamera(force=false){if(scanBusy&&!force)return;scanning=false;if(scanner){try{if(scanner.isScanning)await scanner.stop();scanner.clear();}catch(e){}scanner=null;}show('cameraBox',false);}
function exportCSV(){const safe=x=>{let s=String(x??'');if(/^[=+\-@\t\r\n]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};let rows=[['Descripción','EAN','Código interno','Familia','Aviso días','Urgente días','Caducidad','Cantidad','Estado','Fecha cierre','Registrado por','Cerrado por'],...lots.map(l=>[l.products.name,l.products.ean,l.products.internal_code,l.products.family,l.products.warn_days,l.products.urgent_days,l.expires,l.qty,l.status,l.closed_at,l.created_by,l.closed_by])];let blob=new Blob(['\ufeff'+rows.map(r=>r.map(safe).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'});let a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='caducontrol-'+todayISO()+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);message('CSV exportado con lotes activos e históricos.');}
setup();(async()=>{try{let c=window.CADU_CONFIG;if(!c||c.url.includes('TU_PROYECTO')||c.key.includes('TU_CLAVE'))throw Error('Falta configurar config.js. Sigue el manual de instalación.');if(!window.supabase)throw Error('No se pudo cargar Supabase. Comprueba Internet.');db=window.supabase.createClient(c.url,c.key);await session();db.auth.onAuthStateChange((event,s)=>{
 const id=s?.user.id||null;
 if(id!==currentUserId&&(event==='SIGNED_IN'||event==='SIGNED_OUT')){
  currentUserId=id;++sessionVersion;loading=false;resetAccountView();
  setTimeout(()=>session().catch(fail),0);
 }
 });if('serviceWorker'in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});}catch(e){fail(e);}})();
