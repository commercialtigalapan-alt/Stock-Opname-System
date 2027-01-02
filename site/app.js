import {createClient} from './supabase.js?v=2.121.0'; // v83: ikut di situs sendiri, tidak bergantung pada esm.sh
import {SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY} from './config.js';
// v50: versi aplikasi. Saat deploy, GitHub Actions menulis site/version.json dari nilai ini
// dan menyamakan ?v= di index.html, jadi cukup ubah di satu tempat.
export const APP_VERSION='20270102-v105';

const sb=createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
const root=document.querySelector('#root');
const SPV_AREAS=['AREA-SULSEL','AREA-SULTENG','AREA-SULBAR','AREA-KALTIM','AREA-SULUT','AREA-SULTRA'];
const POS=[['display','Display'],['reject','Reject'],['rak_utama','Rak Utama'],['rak_cadangan','Rak Cadangan']];
const state={me:null,stores:[],dashboard:[],page:'dashboard',store:'',online:true,badges:{},
 dash:{tab:'kpi',store:'',type:'',range:null},
 sch:{store:'',range:null,rows:[]},
 exp:{store:'',range:null,rows:[],sel:new Set()},
 count:{offset:0,search:'',filter:'ALL',team:'',data:null,open:false,sel:new Set(),listQ:'',rows:[]},
 validation:{offset:0,search:'',filter:'VARIANCE',status:'ALL',data:null,open:false,cycle:'',listQ:'',rows:[]},
 builder:null,cov:{store:'',filter:'ALL',search:'',offset:0,data:null,selectMode:'MANUAL',sel:new Set(),skipMode:false,skipSearch:'',skipOffset:0,skipSelected:new Map(),skipReason:'TIDAK_TERSEDIA',skipNote:'',tab:'',g:{cycle:'',team:'',filter:'ALL',search:'',offset:0,data:null}},
 tracking:{store:'',search:'',category:'',color:'',from:'',to:'',month:'',year:'',kind:'ALL',offset:0,data:null,options:null},
 repeat:{store:'',search:'',min:2,offset:0,data:null,open:new Set()}};
let upRows=[];
let upCheck=null;
let upConflicts=[];
let inflight=0;
let calc=null;

/* ---------- helper umum ---------- */
const escapeHTML=v=>String(v??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const NF=new Intl.NumberFormat('id-ID'); // v84: dibuat sekali, dulu dibuat ulang untuk setiap angka
const n=v=>NF.format(Number(v)||0);
const signed=v=>(Number(v)>0?'+':'')+n(v);
const P=v=>v===null||v===undefined?'—':new Intl.NumberFormat('id-ID',{maximumFractionDigits:1}).format(Number(v)*100)+'%';
const rp=(v,sign=false)=>{const x=Number(v)||0;return (x<0?'-':(sign&&x>0?'+':''))+'Rp '+n(Math.abs(x))};
const bytes=b=>{const x=Number(b)||0;if(x<1024)return x+' B';if(x<1048576)return (x/1024).toFixed(1)+' KB';if(x<1073741824)return (x/1048576).toFixed(1)+' MB';return (x/1073741824).toFixed(2)+' GB'};
const $=sel=>document.querySelector(sel);
const $$=sel=>Array.from(document.querySelectorAll(sel));
const toast=(s,isErr=false)=>{const el=$('#toast');el.textContent=s;el.className='toast'+(isErr?' error':'');clearTimeout(el._t);el._t=setTimeout(()=>el.classList.add('hidden'),5500)};
const busy=d=>{inflight=Math.max(0,inflight+d);const p=$('#progress');if(p)p.classList.toggle('on',inflight>0)};
const SYNC_RPCS=new Set(['upload','add_items','put_items','grand_dobel','team_done','start','start_cycle','start_cycle_checked','submit','submit_free','reason_all','grand_submit','approve','recount','validate_edit','validate_line','schedule_create','schedule_update','grand_schedule_save','jadwal_tambahan','jadwal_baru','grand_start','schedule_delete','archive_cycles','hard_delete','unlock','ba_revalidate','ba_revalidate_export','grand_satu_ulang','ba_create','ba_sign','ba_sign_bulk','ba_reason_set','ba_adjust','ba_adjust_bulk','ba_clean','assign_user','set_store_spv','set_store_area','rounds_resync','item_lock_override','item_lock_override_filter','skip_items','activate_user','store_save','store_delete','user_access_save','store_spv_set','inventory_clear','archive_restore','pos_team_set']);
// v45: Cache pendek HANYA untuk read-only ringkasan; bukan input, Counting, Validasi,
// BA, Tracking, atau Cakupan. Semua cache di memori tab, tidak disimpan lintas login.
const REPORT_CACHE_MS=30000;
const REPORT_RPCS=new Set(['badges','dashboard','kpi','store_analytics','accuracy_trend','rotation_dashboard']);
const reportCache=new Map(), reportPending=new Map();
let reportGeneration=0;
function invalidateReportCache(){soCache.clear();satu.at=0;s88Nama.at=0;reportGeneration++;reportCache.clear();reportPending.clear()}
/* v096: ringkasan berat yang jarang berubah disimpan lebih lama. Perputaran SO hanya berubah saat ada SO Approved: 10 menit.
   Analitik toko dipakai ulang 2 menit hanya untuk penyegaran di belakang layar. Tombol Refresh dan aksi sendiri selalu mengambil baru. */
const awetCache=new Map(),AWET={rotation_dashboard:600000,store_analytics:120000,hpp_dash:600000};
async function reportRpc(name,args={}){
 const lama=AWET[name];if(!lama)return reportAmbil(name,args);
 const k=(state.me?.id||'')+name+'|'+JSON.stringify(args),hit=awetCache.get(k);
 if(hit&&Date.now()-hit.at<lama&&(silentNow||name==='rotation_dashboard'||name==='hpp_dash'))return hit.data;
 const data=await reportAmbil(name,args);awetCache.set(k,{at:Date.now(),data});return data;
}
async function reportAmbil(name,args={}){
 if(!REPORT_RPCS.has(name))return rpc(name,args);
 const key=name+'|'+JSON.stringify(args);
 const hit=reportCache.get(key);
 if(hit&&Date.now()-hit.at<REPORT_CACHE_MS)return hit.data;
 if(reportPending.has(key))return reportPending.get(key);
 const generation=reportGeneration;
 const req=rpc(name,args).then(data=>{
  if(generation===reportGeneration)reportCache.set(key,{at:Date.now(),data});
  return data;
 }).finally(()=>{if(reportPending.get(key)===req)reportPending.delete(key)});
 reportPending.set(key,req);
 return req;
}
/* ---------- v78: sesi login habis ----------
   Tanpa sesi, permintaan terkirim sebagai tamu dan database menjawab "permission denied for function tsi_so_...".
   Permintaan yang ditolak seperti itu belum menjalankan apa pun, jadi aman diulang: sesi disegarkan dulu; bila memang
   sudah habis, muncul jendela Masuk lagi di atas halaman dan permintaan yang tertunda dilanjutkan sesudahnya. */
const authLost=e=>!!e&&(/^PGRST30[123]$/.test(e.code||'')||(e.code==='42501'&&/permission denied for (function|schema)/i.test(e.message||'')));
let sessBusy=null,sessWait=null,sessLeaving=false;
const sessionCheck=e=>sessBusy||(sessBusy=(async()=>{
 let {data,error}=await sb.auth.getSession();
 if(data?.session&&/^PGRST/.test(e.code||''))({data,error}=await sb.auth.refreshSession());
 if(data?.session)return 'ok';
 return error&&(netDown(error)||error.name==='AuthRetryableFetchError')?'net':'lost';
})().finally(()=>{sessBusy=null}));
async function callRpc(fn,args){
 let r=await sb.rpc(fn,args);
 if(!authLost(r.error))return r;
 const s=await sessionCheck(r.error);
 if(s==='net')return {data:null,error:{message:'Failed to fetch'}}; // sinyal putus saat sesi disegarkan: akun tetap masuk
 if(s==='lost'){
  if(!state.me)return {data:null,error:{code:'PGRST301',message:'Sesi berakhir. Silakan masuk lagi.'}};
  await relogin();
 }
 r=await sb.rpc(fn,args);
 if(authLost(r.error)&&r.error.code==='42501')return {data:null,error:{code:'TSI_IZIN',message:`Server belum memberi izin untuk ${fn}. Admin perlu menjalankan SQL 202612300078_izin_dan_live_jadwal.sql di Supabase.`}};
 return r;
}
function relogin(){
 if(sessWait)return sessWait.p;
 const w=sessWait={email:String(state.me?.email||'')};
 w.p=new Promise((ok,no)=>{w.ok=ok;w.no=no});w.p.catch(()=>{});
 const ov=document.createElement('div');ov.id='sessModal';ov.className='sess-bg';
 ov.innerHTML=`<div class="modal sess-card" role="dialog" aria-modal="true" aria-labelledby="sessT"><h3 id="sessT">Sesi login habis</h3>
  <p>Masuk lagi untuk melanjutkan. Halaman ini tidak ditutup, dan hitungan yang sudah diketik tetap aman di perangkat ini.</p>
  <form id="sessForm" novalidate><label for="sessMail">Email</label><input id="sessMail" class="input" type="email" autocomplete="username" value="${escapeHTML(w.email)}" readonly/>
  <label for="sessPass">Password</label><input id="sessPass" class="input" type="password" autocomplete="current-password"/>
  <p class="sess-err" id="sessErr" role="alert"></p><button class="btn primary" type="submit" id="sessBtn">Masuk lagi</button></form>
  <button class="link-btn" type="button" id="sessOut">Keluar atau ganti akun</button></div>`;
 document.body.appendChild(ov);$('#sessPass').focus();
 $('#sessForm').onsubmit=async e=>{e.preventDefault();
  const password=$('#sessPass').value,b=$('#sessBtn'),say=t=>{const el=$('#sessErr');if(el)el.textContent=t};
  if(!password)return say('Isi password dulu.');
  b.disabled=true;b.textContent='Memproses…';say('');
  try{const {data,error}=await sb.auth.signInWithPassword({email:w.email,password});if(error)throw error;sessBack(data.session)}
  catch(ex){say(netDown(ex)?'Tidak ada internet. Coba lagi setelah tersambung.':/invalid login/i.test(ex.message||'')?'Password salah.':ex.message);b.disabled=false;b.textContent='Masuk lagi'}};
 $('#sessOut').onclick=()=>{sessEnd();w.no(Error('Anda keluar dari akun ini.'));ACT['logout']().catch(()=>{state.me=null;loginView()})};
 return w.p;
}
function sessEnd(){$('#sessModal')?.remove();sessWait=null}
function sessBack(session){
 const w=sessWait;if(!w||!session)return;
 if(String(session.user?.email||'').toLowerCase()!==w.email.toLowerCase()){location.reload();return} // akun lain masuk lewat tab lain
 sessEnd();w.ok();toast('Sudah masuk lagi. Pekerjaan dilanjutkan.');
 if(state.page==='count'){syncDrafts();refreshCountRows()}
}
// Dipanggil dari onAuthStateChange. Ditunda sebentar karena fungsi auth tidak boleh dipanggil di dalamnya.
function sessEvent(ev,session){
 if(ev==='SIGNED_OUT')setTimeout(()=>{if(state.me&&!sessLeaving)relogin()},0);
 else if(session&&(ev==='SIGNED_IN'||ev==='TOKEN_REFRESHED'))setTimeout(()=>sessBack(session),0);
}
// v70: pembaruan di belakang layar (live, perubahan dari perangkat lain) tidak menyalakan garis loading.
/* v94: bila server menjawab time out, penyegaran otomatis berhenti dulu (30 detik, lalu 60, paling lama 2 menit)
   supaya server sempat pulih. Menu yang dibuka sendiri dan simpan hitungan tetap berjalan. */
let sibukSampai=0,sibukKali=0;
function sibukCatat(){if(Date.now()-sibukSampai>300000)sibukKali=0;if(Date.now()<sibukSampai)return;sibukSampai=Date.now()+Math.min(120000,30000*2**sibukKali++)*(.8+Math.random()*.4)}
const serverSibuk=()=>Date.now()<sibukSampai;
let silentNow=0;
const silently=async f=>{silentNow++;try{return await f()}finally{silentNow--}};
const rpc=async(name,args={})=>{const show=!silentNow;if(show)busy(1);try{
 let {data,error}=await callRpc('tsi_so_'+name,args);
 if(isTimeout(error)){
  sibukCatat();
  // Hanya permintaan baca yang diulang, sekali, setelah jeda acak supaya semua perangkat tidak kembali bersamaan.
  if(show&&!SYNC_RPCS.has(name)&&!/^(save|store|user|set|hpp_(save|upload|set)|delete|archive)/.test(name)){await sleep(1200+Math.random()*2300);({data,error}=await callRpc('tsi_so_'+name,args));if(isTimeout(error))sibukCatat()}
 }
 if(error){if(!error.code)state.online=false;const ex=new Error(error.message||'Terjadi kesalahan server');ex.code=error.code||'';throw ex}
 state.online=true;
 if(SYNC_RPCS.has(name)){awetCache.clear();nilaiD.at=0;warnaCache.clear();invalidateReportCache();snaps.clear();trackCache.clear();if(!state.syncMute)notifySync(name,syncStoreOf(args))}
 else if(name==='save_counts'||name==='save_row_with_status'||name==='save_pos'||name==='save_pos_team')invalidateReportCache();
 return data;
}finally{if(show)busy(-1)}};
const iso=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
const isoUTC=d=>d.toISOString().slice(0,10);
state.dash.range=newRange();state.sch.range=newRange();state.exp.range={...newRange(),kind:'d30'};
const fmtDate=d=>d?new Date(d+'T00:00:00').toLocaleDateString('id-ID',{day:'numeric',month:'short',year:'numeric'}):'—';
const fmtShort=d=>new Date(d+'T00:00:00').toLocaleDateString('id-ID',{day:'numeric',month:'short'});
const ini=s=>{const t=String(s||'?').split('@')[0].trim();const w=t.split(/\s+/).filter(Boolean);
 return (w.length>1?w[0][0]+w[1][0]:((t.match(/[a-zA-Z0-9]/g)||['?']).slice(0,2).join(''))).toUpperCase()};
const ROLE_LABEL={admin:'Admin',spv:'SPV',store:'Store'};
const TONE={SCHEDULED:'blue',COUNTING:'blue',RECOUNT:'orange',SUBMITTED:'orange',APPROVED:'green','BELUM SO':'gray',BELUM:'gray',SELISIH:'red',TALLY:'green'};
const chip=(s,label)=>`<span class="chip ${TONE[s]||'gray'}"><i></i>${escapeHTML(label||(s==='SUBMITTED'?'Validasi SPV':s)||'BELUM SO')}</span>`;
/* v91: satu bentuk progres untuk seluruh aplikasi. rel = batang bergaris, ring = lingkaran persen, tahap = posisi SO. */
const rel=(segs,cls='')=>`<span class="rel ${cls}" aria-hidden="true">${segs.map(([w,c])=>w>0?`<i class="${c}" style="width:${Math.min(100,w)}%"></i>`:'').join('')}</span>`;
const ring=(p,teks,cls='')=>`<span class="ring ${cls} ${String(teks).length>5?'pjg':''}" style="--p:${Math.max(0,Math.min(100,Number(p)||0))}"><b>${teks}</b></span>`;
const TAHAP={SCHEDULED:[1,'Terjadwal'],COUNTING:[2,'Sedang dihitung'],RECOUNT:[2,'Hitung ulang'],SUBMITTED:[3,'Menunggu validasi SPV'],APPROVED:[4,'Selesai']};
const tahap=s=>{const t=TAHAP[s];return t?`<span class="tahap t${t[0]}" title="Tahap ${t[0]} dari 4: ${t[1]}"><i></i><i></i><i></i><i></i></span>`:''};
const labelStore=code=>state.stores.find(x=>x.code===code)?.name||code;
const wrap=html=>root.innerHTML=html;
const isAdmin=()=>state.me.role==='admin';
const canSkipStore=()=>state.me?.role==='admin'||state.me?.role==='store';
const canManage=()=>state.me.role==='admin'||state.me.role==='spv';
const btn=(label,act,kind='',attrs={})=>`<button class="btn ${kind}" data-act="${act}"${Object.entries(attrs).map(([k,v])=>` data-${k}="${escapeHTML(v)}"`).join('')}>${label}</button>`;
const ACT={};
const CHG={};
/* ---------- v83: tampilan lama tidak boleh menimpa halaman yang sedang dibuka ----------
   Setiap fungsi halaman mengambil tiket sebelum meminta data. Bila sesudahnya pengguna sudah pindah menu atau
   halaman yang sama sudah dimuat ulang, hasil lama dibuang diam-diam. */
const STALE=Object.assign(new Error('Tampilan sudah berganti'),{stale:true});
let viewSeq=0;
const viewTicket=()=>{const seq=++viewSeq,page=state.page;return ()=>{if(seq!==viewSeq||page!==state.page)throw STALE}};
// Pesan untuk pengguna: fungsi server yang belum dipasang dan koneksi putus dijelaskan dengan kata biasa.
function errText(ex){
 const m=String(ex?.message||'Terjadi kesalahan.');
 if(isTimeout(ex))return 'Server sedang sibuk, permintaan ini belum sempat selesai. Hitungan yang sudah diketik tetap aman. Coba lagi sebentar lagi.';
 const fn=(m.match(/tsi_so_\w+/)||[])[0];
 if(ex?.code==='PGRST202'||/could not find the function|schema cache/i.test(m))return `Fitur ini belum aktif di server${fn?` (fungsi ${fn} belum ada)`:''}. Admin perlu menjalankan SQL terbaru di Supabase, lalu Refresh.`;
 if(!ex?.code&&/failed to fetch|networkerror|load failed|fetch failed/i.test(m))return 'Internet terputus atau server tidak menjawab. Periksa koneksi, lalu coba lagi.';
 return m;
}
const showErr=ex=>{if(!ex?.stale)toast(errText(ex),true)};

document.addEventListener('click',async e=>{
 const el=e.target.closest('[data-act]');if(!el)return;const fn=ACT[el.dataset.act];if(!fn)return;
 e.preventDefault();if(el.classList.contains('is-busy'))return;
 el.classList.add('is-busy');el.disabled=true;
 try{await fn(el)}catch(err){showErr(err)}finally{if(el.isConnected){el.disabled=false;el.classList.remove('is-busy')}}
});
document.addEventListener('change',async e=>{const el=e.target.closest('[data-change]');if(!el)return;const fn=CHG[el.dataset.change];if(!fn)return;try{await fn(el)}catch(err){showErr(err)}});
document.addEventListener('input',e=>{
 if(e.target.id==='covSkipNote'){state.cov.skipNote=e.target.value}
 else if(e.target.id==='cListSearch'){state.count.listQ=e.target.value;drawCountRows()}
 else if(e.target.id==='vListSearch'){state.validation.listQ=e.target.value;drawValRows()}
});

/* ---------- warna: nama warna dibaca persis seperti fungsi SQL tsi_so_color_name ---------- */
function colorName(name,cat){
 const up=String(name||'').toUpperCase().trim();
 const c=String(cat||'').toUpperCase().trim();
 const m=up.match(/^(.*?)\s+\d+S(\s|$)/);
 let v=m?m[1]:((c&&up.startsWith(c+' '))?up.slice(c.length+1):up);
 v=(' '+v).replace(/(\s+(XXXS|XXS|XS|S|M|L|XL|XXL|XXXL|[2-6]XL|ALL\s?SIZE|FREE\s?SIZE|\d{1,3}))+$/,'').trim();
 v=v.replace(/^DEFECT\s+[ABC](?:\d+(?:-\d+)?)?\s+/,'').replace(/^REJECT\s+/,'');
 v=v.replace(/\s+(?:\+\s*RIB|KID|KIDS|PDK|PJG|TUNIK|OS|MAMU)(?:\s+(?:KID|KIDS|PDK|PJG|MAMU))?$/,'').trim();
 return v||'TANPA WARNA';
}
const COLOR_EXACT={'HITAM':'#111827','PUTIH':'#ffffff','ABU MUDA':'#c4c9d1','ABU TUA':'#4b5563','TANPA WARNA':'#e5e7eb',
 'SKY BLUE':'#7dd3fc','STEEL BLUE':'#4b6584','ORANGE BATA':'#c2410c','COKLAT TUA':'#6b3f24','MERAH CABE':'#dc2626',
 'BENHUR':'#2563eb','TOSCA':'#14b8a6','TURKIS':'#06b6d4','CREAM':'#f3e3bf','NAVY':'#1e3a8a','MAROON':'#7f1d1d','BURGUNDY':'#800020',
 'OFF WHITE':'#f8f5ee','BABY PINK':'#f9c6d6','ALMOND BROWN':'#a0785a','BLUSH RED':'#d9546b','BABY BLUE':'#bae6fd','PUTIH ARMY':'#c8cfb0','PUTIH-ARMY':'#c8cfb0'};
const COLOR_LIBRARY = {"ABU MISTY":"#a3a5a8","ABU SDG":"#787d85","ABU SEDANG":"#787d85","HITAM MLS":"#17191c","PUTIH MLS":"#f7f7f4","COKLAT SUSU":"#b38463","COKLAT TUA":"#59392b","HIJAU BTL":"#125b36","HIJAU BOTOL":"#125b36","HIJAU ARMY":"#556b36","HIJAU FUJI":"#4b9b64","HIJAU PCK":"#95ae41","HIJAU PUCAT":"#95ae41","HIJAU LUMUT":"#526d34","CACTUS GRN":"#687d4d","CACTUS GREEN":"#687d4d","MINERAL GREEN":"#6c9589","MINERAL GREEN KID":"#6c9589","PASTEL GREEN":"#b4d4b2","SAGE GREEN":"#9dac8d","OLIVE GREEN":"#757f48","ELECTRIC LM":"#c0d84b","KUNING BSK":"#f4c047","KUNING KNR":"#f4e33a","BABY YLW":"#faef99","FANTA":"#f04a69","SALEM":"#ffa596","SALMON RED":"#dc6970","DUSTY PINK":"#c88c9e","PINK SOFT":"#f6a9c6","BLUSH ORANGE":"#e79c7f","DEEP BLUE":"#21466c","DENIM BLUE":"#4e719d","DARK GREY":"#54585f","MEDIAVAL BLUE":"#54748e","MEDIEVAL BLUE":"#54748e","TOFFEE":"#ae7b50","MAHOGANY":"#69422e","CINNAMON":"#ae6a45","ALMON BROWN":"#a0785a","ALMOND BROWN":"#a0785a","DUSTY VIOLET":"#9e84af","TWILIGHT MAUVE":"#9b8196","SENECA ROCK":"#8f928d","SUGAR SWIZZLE":"#eee4d5","PUTIH NETRAL":"#f8f8f3","BLACK NT":"#151515","AUTUMN ORANGE":"#c86a31","JET BLACK":"#101014","TOSCA MUDA":"#89dacc","SALMON":"#fa8072","BLUSH RED":"#d9546b","BABY PINK":"#f9c6d6","OFF WHITE":"#f8f5ee","ORANGE BATA":"#c2410c","STEEL BLUE":"#4b6584","MERAH CABE":"#dc2626","BENHUR":"#2563eb","TURKIS":"#06b6d4","NAVY BLUE":"#172b54","BLACK":"#141414","LIGHT BROWN":"#ba916d","DARK BROWN":"#5b3a2a","ATLANTIC SEA":"#3b7382","BERING SEA":"#317a80","TERRA COTTA":"#c57050","TERRACOTTA":"#c57050","KHAKY":"#c3b091","KHAKI":"#c3b091","DIJON":"#c29b37","SYCAMORE":"#b4a283","ERMINE":"#e8e2d7","POPPY SEED":"#575a60","POPY SEED":"#575a60","CROCODILE":"#5b6543","BUTTER":"#f6e2a8","TWILIGHT":"#8c7690","DEEP BL":"#21466c","TERRA COTTA POCKET":"#c57050","ATLANTIC SEA KID":"#3b7382","PUTIH NAVY":"#8a9eb8","PUTIH HITAM":"#a6a8ad","PUTIH TOFFEE":"#c6b3a2","BLACK CHOCO":"#534638","CREAM ARMY":"#b3ad85","WHITE NAVY":"#8a9eb8"};
const COLOR_WORD={HITAM:'#111827',BLACK:'#111827',BLACKS:'#111827',BLK:'#111827',JET:'#111827',ONYX:'#111827',
 PUTIH:'#ffffff',WHITE:'#ffffff',WHT:'#ffffff',IVORY:'#fffff0',GADING:'#f5ecd7',SUSU:'#fbf7ee',SNOW:'#fffafa',PEARL:'#f3efe6',
 ABU:'#9ca3af',GREY:'#9ca3af',GRAY:'#9ca3af',GRY:'#9ca3af',CHARCOAL:'#374151',ARANG:'#374151',ANTRASIT:'#3f3f46',ANTHRACITE:'#3f3f46',
 SILVER:'#c0c0c0',PERAK:'#c0c0c0',SMOKE:'#8e9196',MELANGE:'#a8a29e',MARLE:'#a8a29e',HEATHER:'#a8a29e',
 BIRU:'#2563eb',BLUE:'#2563eb',BLU:'#2563eb',NAVY:'#1e3a8a',NVY:'#1e3a8a',ROYAL:'#2563eb',COBALT:'#1d4ed8',LAUT:'#1e40af',MARINE:'#1e3a8a',
 DENIM:'#3b5b92',JEANS:'#3b5b92',SKY:'#7dd3fc',LANGIT:'#7dd3fc',INDIGO:'#3f51b5',SAPPHIRE:'#1d4ed8',CYAN:'#06b6d4',AQUA:'#22d3ee',
 STEEL:'#4b6584',TOSCA:'#14b8a6',TEAL:'#14b8a6',TURKIS:'#06b6d4',TURQUOISE:'#06b6d4',PETROL:'#0f5e6e',BENHUR:'#2563eb',
 HIJAU:'#16a34a',GREEN:'#16a34a',GRN:'#16a34a',ARMY:'#4b5320',MILITER:'#4b5320',MILITARY:'#4b5320',OLIVE:'#6b7a2b',OLV:'#6b7a2b',ZAITUN:'#6b7a2b',
 LUMUT:'#4d7c0f',MINT:'#86efac',LIME:'#84cc16',APEL:'#a3c93a',EMERALD:'#059669',SAGE:'#9caf88',FOREST:'#166534',BOTOL:'#14532d',BOTTLE:'#14532d',
 MERAH:'#dc2626',RED:'#dc2626',CABE:'#dc2626',CHERRY:'#be123c',RUBY:'#9f1239',SCARLET:'#ef4444',CRIMSON:'#b91c1c',TOMAT:'#e11d48',
 MAROON:'#7f1d1d',MRN:'#7f1d1d',BURGUNDY:'#800020',WINE:'#722f37',ANGGUR:'#722f37',
 ORANGE:'#f97316',JINGGA:'#f97316',BATA:'#c2410c',CORAL:'#ff7f50',SALMON:'#fa8072',PEACH:'#ffcba4',TERRACOTTA:'#c2410c',
 KUNING:'#facc15',YELLOW:'#facc15',MUSTARD:'#d4a017',GOLD:'#d4af37',GOLDEN:'#d4af37',EMAS:'#d4af37',LEMON:'#fde047',
 PINK:'#ec4899',FUCHSIA:'#d946ef',MAGENTA:'#c026d3',ROSE:'#e11d48',BLUSH:'#f4a7b9',
 UNGU:'#7c3aed',PURPLE:'#7c3aed',VIOLET:'#8b5cf6',LILAC:'#c8a2c8',LILA:'#c8a2c8',LAVENDER:'#b4a7d6',PLUM:'#8e4585',MAUVE:'#b784a7',TERONG:'#5b2c6f',GRAPE:'#6b2d8b',
 COKLAT:'#92400e',COKELAT:'#92400e',BROWN:'#92400e',BRN:'#92400e',CHOCO:'#5c3a21',CHOCOLATE:'#5c3a21',MOCHA:'#7b5b4a',MOCCA:'#7b5b4a',TOBACCO:'#8b5a2b',TOBACO:'#8b5a2b',
 KOPI:'#6f4e37',COFFEE:'#6f4e37',SADDLE:'#8b5a2b',TAN:'#b08d57',CAMEL:'#c19a6b',TAUPE:'#8b8589',MARRON:'#7b3f00',HAZEL:'#8e7055',KAYU:'#8b5a2b',
 BEIGE:'#d8c3a5',KHAKI:'#c3b091',KHK:'#c3b091',SAND:'#e0cda9',PASIR:'#e0cda9',NUDE:'#e8c9b1',SKIN:'#e8c9b1',KULIT:'#e8c9b1',ALMOND:'#efdecd',
 CREAM:'#f3e3bf',KRIM:'#f3e3bf',CRM:'#f3e3bf',OATMEAL:'#e6dccb',LINEN:'#ede6d6',LINNEN:'#ede6d6',ECRU:'#e5dccb'};
const MOD_LIGHT=/^(BABY|MUDA|LIGHT|LT|PALE|SOFT)$/, MOD_DARK=/^(TUA|DARK|DK|DEEP)$/;
const hexToRgb=h=>{const v=parseInt(h.slice(1),16);return[(v>>16)&255,(v>>8)&255,v&255]};
const rgbToHex=c=>'#'+c.map(x=>Math.round(Math.max(0,Math.min(255,x))).toString(16).padStart(2,'0')).join('');
const mixHex=(hex,target,t)=>{const a=hexToRgb(hex),b=hexToRgb(target);return rgbToHex(a.map((x,i)=>x+(b[i]-x)*t))};
const luminance=hex=>{const c=hexToRgb(hex).map(v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)});return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2]};
const hexMemo=new Map();
let colorKeys=null;
function colorHex(name){
 const raw=String(name||'');let hex=hexMemo.get(raw);
 if(!hex){hex=colorHexOf(raw);hexMemo.set(raw,hex)}
 return hex;
}
function colorHexOf(name){
 const key=name.toUpperCase().replace(/[-\/_]+/g,' ').replace(/\s+/g,' ').trim();
 if(COLOR_LIBRARY[key])return COLOR_LIBRARY[key];
 if(COLOR_EXACT[key])return COLOR_EXACT[key];
 // Nama produk yang mengandung keterangan model/seri tetap menggunakan warna
 // yang dikenali, dengan prioritas kecocokan frasa terpanjang.
 colorKeys??=Object.keys(COLOR_LIBRARY).filter(c=>c.length>=4).sort((a,b)=>b.length-a.length);
 const known=colorKeys.find(c=>
   (key===c || key.startsWith(c+' ') || key.endsWith(' '+c) || key.includes(' '+c+' ')));
 if(known)return COLOR_LIBRARY[known];
 const words=key.split(' ').filter(Boolean);
 const base=words.find(w=>COLOR_WORD[w]);
 if(!base)return '#94a3b8';
 let hex=COLOR_WORD[base];
 if(words.some(w=>MOD_LIGHT.test(w)))hex=mixHex(hex,'#ffffff',0.4);
 if(words.some(w=>MOD_DARK.test(w)))hex=mixHex(hex,'#000000',0.3);
 return hex;
}
function colorStyle(name){const hex=colorHex(name);const lum=luminance(hex);return{bg:hex,fg:lum>0.45?'#111827':'#ffffff',ring:lum>0.8}}
const swatchStyle=st=>`background:${st.bg};${st.ring?'box-shadow:inset 0 0 0 1.5px #94a3b8;':''}`;
const isDarkHex=hex=>luminance(hex)<0.3;
const nameBadge=(name,cat)=>{const cn=colorName(name,cat);const hex=colorHex(cn);const dk=isDarkHex(hex);
 return `<span class="nbadge-c ${dk?'dk':''}" style="${dk?`background:${hex};border-color:${hex}`:`background:linear-gradient(90deg,${hex}55,${hex}22);border-color:${hex}88`}" title="Warna: ${escapeHTML(cn)}">${escapeHTML(name)}</span>`};
const colorChip=(name)=>{const st=colorStyle(name);return `<span class="cchip"><i style="${swatchStyle(st)}"></i>${escapeHTML(name)}</span>`};

/* ---------- rentang: minggu ISO, bulan, tahun, 30/90 hari, atau tanggal sendiri ---------- */
const RANGE_LABEL={all:'Semua Periode',week:'Per Minggu',month:'Per Bulan',year:'Per Tahun',d30:'30 Hari Terakhir',d90:'90 Hari Terakhir',custom:'Rentang Tanggal'};
function isoWeekOf(t){
 const d=new Date(Date.UTC(t.getFullYear(),t.getMonth(),t.getDate()));
 const dayNum=d.getUTCDay()||7;d.setUTCDate(d.getUTCDate()+4-dayNum);
 const ys=new Date(Date.UTC(d.getUTCFullYear(),0,1));
 return{y:d.getUTCFullYear(),w:Math.ceil((((d-ys)/864e5)+1)/7)};
}
function isoWeekStart(y,w){const j=new Date(Date.UTC(y,0,4));const dow=(j.getUTCDay()+6)%7;const m1=new Date(j);m1.setUTCDate(j.getUTCDate()-dow+(w-1)*7);return m1}
function isoWeeksIn(y){return isoWeekOf(new Date(y,11,28)).w}
function newRange(){const t=new Date();const w=isoWeekOf(t);return{kind:'all',week:`${w.y}-${w.w}`,month:iso(t).slice(0,7),year:String(t.getFullYear()),from:'',to:''}}
function rangeBounds(r){
 const t=new Date();const today=iso(t);
 switch(r.kind){
  case 'week':{const [y,w]=r.week.split('-').map(Number);const s=isoWeekStart(y,w);const e=new Date(s);e.setUTCDate(s.getUTCDate()+6);return[isoUTC(s),isoUTC(e)]}
  case 'month':{const [y,m]=r.month.split('-').map(Number);return[iso(new Date(y,m-1,1)),iso(new Date(y,m,0))]}
  case 'year':return[r.year+'-01-01',r.year+'-12-31'];
  case 'd30':return[iso(new Date(Date.now()-29*864e5)),today];
  case 'd90':return[iso(new Date(Date.now()-89*864e5)),today];
  case 'custom':return[r.from||null,r.to||null];
  default:return[null,null];
 }
}
function rangeSummary(r){
 const [a,b]=rangeBounds(r);
 if(!a&&!b)return 'Semua periode';
 return `${a?fmtShort(a):'awal'} – ${b?fmtShort(b):'sekarang'}`;
}
function rangeControlHTML(p,r){
 const Y=new Date().getFullYear();
 let extra='';
 if(r.kind==='week'){
  const opts=[];
  for(const y of [Y-1,Y])for(let w=1;w<=isoWeeksIn(y);w++){const s=isoWeekStart(y,w);const e=new Date(s);e.setUTCDate(s.getUTCDate()+6);const v=`${y}-${w}`;opts.push(`<option value="${v}" ${r.week===v?'selected':''}>Minggu ${w} · ${fmtShort(isoUTC(s))} – ${fmtShort(isoUTC(e))} ${y}</option>`)}
  extra=`<select class="input select wide" data-change="rng" data-p="${p}" data-f="week">${opts.join('')}</select>`;
 }else if(r.kind==='month'){
  extra=`<input class="input" type="month" value="${escapeHTML(r.month)}" data-change="rng" data-p="${p}" data-f="month"/>`;
 }else if(r.kind==='year'){
  extra=`<select class="input select" data-change="rng" data-p="${p}" data-f="year">${[Y-2,Y-1,Y,Y+1].map(y=>`<option value="${y}" ${String(y)===r.year?'selected':''}>Tahun ${y}</option>`).join('')}</select>`;
 }else if(r.kind==='custom'){
  extra=`<input class="input" type="date" value="${escapeHTML(r.from)}" data-change="rng" data-p="${p}" data-f="from" aria-label="Tanggal awal"/><span class="muted small">s/d</span><input class="input" type="date" value="${escapeHTML(r.to)}" data-change="rng" data-p="${p}" data-f="to" aria-label="Tanggal akhir"/>`;
 }
 return `<div class="range-ctl"><select class="input select" data-change="rng" data-p="${p}" data-f="kind">${Object.entries(RANGE_LABEL).map(([v,l])=>`<option value="${v}" ${r.kind===v?'selected':''}>${l}</option>`).join('')}</select>${extra}<span class="range-sum small muted">${escapeHTML(rangeSummary(r))}</span>${rstHTML(p)}</div>`;
}
const rangeOf=p=>p==='dash'?state.dash.range:p==='exp'?state.exp.range:state.sch.range;
const rangeRefresh=p=>p==='dash'?showDashboard():p==='exp'?showExport():showSchedule();
CHG['rng']=async el=>{
 const p=el.dataset.p,f=el.dataset.f,r=rangeOf(p);
 r[f]=el.value;
 if(f==='kind'&&el.value==='custom'&&!r.from&&!r.to){await rangeRefresh(p);return}
 if(f==='from'||f==='to'){if(r.from&&r.to&&r.from>r.to){toast('Tanggal awal harus sebelum tanggal akhir.',true);return}}
 await rangeRefresh(p);
};

/* ---------- v65: aplikasi terpasang di HP / tablet / komputer ----------
   sw.js menyimpan file aplikasi supaya terbuka cepat. Data SO tidak pernah disimpan di sana: selalu dari server. */
let installEvt=null;
const isInstalled=()=>matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
const isIOS=()=>/iphone|ipad|ipod/i.test(navigator.userAgent)||(/macintosh/i.test(navigator.userAgent)&&navigator.maxTouchPoints>1);
function installBtnHTML(cls){return isInstalled()?'':`<button type="button" class="${cls} install-btn" data-act="app-install">⤓ Pasang aplikasi</button>`}
addEventListener('beforeinstallprompt',e=>{e.preventDefault();installEvt=e});
addEventListener('appinstalled',()=>{installEvt=null;$$('.install-btn').forEach(x=>x.remove());toast('Aplikasi SO sudah terpasang.')});
ACT['app-install']=async()=>{
 $('#appSheet')?.remove();
 if(installEvt){const e=installEvt;installEvt=null;e.prompt();await e.userChoice.catch(()=>{});return}
 const li=isIOS()?['Buka alamat aplikasi ini di <b>Safari</b>.','Tekan tombol <b>Bagikan</b> (kotak dengan panah ke atas).','Pilih <b>Tambah ke Layar Utama</b>, lalu <b>Tambah</b>.']
  :/android/i.test(navigator.userAgent)?['Buka alamat aplikasi ini di <b>Chrome</b>.','Tekan menu <b>⋮</b> di kanan atas.','Pilih <b>Instal aplikasi</b> atau <b>Tambahkan ke layar utama</b>.']
  :['Buka alamat aplikasi ini di <b>Chrome</b> atau <b>Edge</b>.','Klik ikon <b>Instal</b> di ujung kanan kolom alamat, atau menu <b>⋮</b> lalu <b>Instal</b>.'];
 nbModal('installModal','Pasang aplikasi SO','Sekali saja di setiap perangkat',`<ol class="install-steps">${li.map(x=>`<li>${x}</li>`).join('')}</ol><p class="small muted">Setelah terpasang, buka dari ikon <b>SO Tigalapan</b>. Versi baru masuk otomatis, tidak perlu pasang ulang.</p>`);
};
if('serviceWorker' in navigator&&isSecureContext)addEventListener('load',()=>{
 navigator.serviceWorker.register('sw.js').catch(()=>{});
});
// Tanpa internet: jangan tampilkan halaman login seolah-olah akun keluar.
const netDown=e=>navigator.onLine===false||/failed to fetch|networkerror|load failed|fetch failed/i.test(e?.message||'');
const hasLogin=()=>{try{return Object.keys(localStorage).some(k=>/^sb-.*-auth-token$/.test(k))}catch(e){return false}};
function offlineView(){
 let k=0;try{for(const key of Object.keys(localStorage))if(key.startsWith('tsiSO_draft_'))k+=draftPending(key.slice(12))}catch(e){}
 wrap(`<section class="lg-bg"><div class="lg-card"><div class="lg-brand"><img class="lg-logo" src="logo.png" alt="Tigalapan"/><div><strong>Tigalapan Indonesia</strong><span>Stock Opname System</span></div></div><h1 class="lg-title">Tidak ada internet</h1><p class="lg-sub">Akun Anda tetap masuk. Aplikasi terbuka lagi saat internet kembali.${k?` <b>${n(k)} hitungan</b> yang belum terkirim masih aman di perangkat ini.`:''}</p><button class="lg-submit" type="button" id="offRetry">Coba lagi</button></div></section>`);
 const go=()=>{removeEventListener('online',go);location.reload()};
 addEventListener('online',go);$('#offRetry').onclick=go;
}
// Tombol kembali di HP: tutup menu atau jendela dulu, lalu ke halaman sebelumnya.
// Jendela yang terbuka punya satu langkah riwayat sendiri ({ov:1}), jadi "kembali" tidak keluar dari aplikasi.
const overlays=()=>$$('#appSheet,.modal-bg').filter(x=>x.isConnected);
const hist=(how,o)=>{try{history[how]({soPage:state.page,...o},'')}catch(e){}};
function navPush(){
 const h=history.state;if(h?.soPage===state.page)return;
 hist(h?.soPage&&!h.ov?'pushState':'replaceState');
}
new MutationObserver(()=>{
 if(!state.me)return;
 const open=overlays().length,h=history.state;
 if(open&&!h?.ov)hist('pushState',{ov:1});
 else if(!open&&h?.ov)setTimeout(()=>{const x=history.state;if(x?.ov&&x.soPage===state.page&&!overlays().length)history.back()},60);
}).observe(document.body,{childList:true});
addEventListener('popstate',e=>{
 if(!state.me)return;
 const top=overlays().pop();
 if(top){
  if(top.id==='appSheet')top.remove();else top.querySelector('.modal-head .x')?.click();
  if(overlays().length)hist('pushState',{ov:1});
  return;
 }
 const p=e.state?.soPage;if(p&&PAGE[p]&&p!==state.page)goPage(p);
});
const TAB_ICON={dashboard:'<path d="M3 11l9-8 9 8M5 9.5V21h5v-6h4v6h5V9.5"/>',schedule:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',count:'<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 9l2 2 4-4M8 16h8"/>',coverage:'<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',validation:'<circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/>',more:'<path d="M4 7h16M4 12h16M4 17h16"/>',
 tracking:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',repeat:'<path d="M12 4l9 16H3zM12 10v4M12 17v.01"/>',ba:'<path d="M6 3h9l4 4v14H6zM9 12h7M9 16h5"/>',upload:'<path d="M12 16V4M7 9l5-5 5 5M4 15v5h16v-5"/>',hpp:'<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6.5 12h.01M17.5 12h.01"/>',export:'<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>',drive:'<path d="M7 18a4 4 0 0 1-.5-8 6 6 0 0 1 11.3 1.5A3.5 3.5 0 0 1 17.5 18z"/>',versions:'<path d="M20 11a8 8 0 0 0-14.5-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14.5 4l1.5-2M20 20v-5h-5"/>',admin:'<circle cx="9" cy="8" r="4"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a4 4 0 0 1 0 7M18.5 14.5A6.5 6.5 0 0 1 21.5 20"/>'};
const tabSvg=k=>`<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TAB_ICON[k]}</svg>`;
const TAB_NAME={dashboard:'Dashboard',schedule:'Jadwal',count:'Counting',coverage:'Cakupan',validation:'Validasi'};
function paintTabbar(){
 const el=$('#tabbar');if(!el)return;
 const main=state.me.role==='store'?['dashboard','schedule','count','coverage']:['schedule','count','coverage','validation'],b=state.badges||{};
 el.innerHTML=main.map(k=>`<button type="button" class="${state.page===k?'on':''}" data-act="tab-go" data-p="${k}" ${state.page===k?'aria-current="page"':''}>${tabSvg(k)}<span>${TAB_NAME[k]}</span>${b[k]?`<b class="nbadge">${n(b[k])}</b>`:''}</button>`).join('')+`<button type="button" class="${main.includes(state.page)?'':'on'}" data-act="tab-more" aria-haspopup="dialog">${tabSvg('more')}<span>Menu</span></button>`;
}
ACT['tab-go']=async el=>{$('#appSheet')?.remove();scrollTo(0,0);await goPage(el.dataset.p)};
ACT['sheet-close']=()=>$('#appSheet')?.remove();
ACT['tab-more']=async()=>{
 if($('#appSheet')){$('#appSheet').remove();return}
 const ov=document.createElement('div');ov.id='appSheet';ov.className='app-sheet';ov.setAttribute('role','dialog');ov.setAttribute('aria-label','Menu');
 ov.innerHTML=`<div class="sheet"><div class="sheet-who"><div class="avatar">${escapeHTML(ini(state.me.name||state.me.email))}</div><div><b>${escapeHTML(state.me.name||state.me.email)}</b><small>${ROLE_LABEL[state.me.role]} · ${state.me.role==='store'?escapeHTML(labelStore(state.me.store_code)):'Semua area'} · ${APP_VERSION.split('-').pop()}</small></div><button type="button" class="x" data-act="sheet-close" aria-label="Tutup">×</button></div>
  <div class="sheet-grid">${menu().map(([id,t,ic])=>`<button type="button" class="${state.page===id?'on':''}" data-act="tab-go" data-p="${id}"><i>${TAB_ICON[id]?tabSvg(id):ic}</i><span>${t}</span>${state.badges[id]?`<b class="nbadge">${n(state.badges[id])}</b>`:''}</button>`).join('')}</div>
  <div class="sheet-foot">${installBtnHTML('btn outline')}<button class="btn outline" data-act="logout">Keluar</button></div></div>`;
 ov.addEventListener('click',e=>{if(e.target===ov)ov.remove()});
 document.body.appendChild(ov);
};

/* ---------- auth & shell ---------- */
function loginView(message=''){
 state.me=null;hppHapus();
 const eye='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
 const mail='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>';
 const lock='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
 wrap(`<section class="lg-bg"><div class="lg-card">
  <div class="lg-brand"><img class="lg-logo" src="logo.png" alt="Tigalapan"/><div><strong>Tigalapan Indonesia</strong><span>Stock Opname System</span></div></div>
  <h1 class="lg-title">Selamat datang</h1>
  <p class="lg-sub">Masuk untuk melanjutkan stock opname.</p>
  ${message?`<div class="lg-alert">${escapeHTML(message)}</div>`:''}
  <form id="loginForm" class="lg-form" novalidate>
   <label class="lg-field"><span>Email</span><div class="lg-input"><i>${mail}</i><input id="email" type="email" autocomplete="email" required placeholder="nama@email.com"/></div></label>
   <label class="lg-field"><span>Password</span><div class="lg-input"><i>${lock}</i><input id="password" type="password" minlength="6" autocomplete="current-password" required placeholder="Masukkan password"/><button type="button" class="lg-eye" id="pwToggle" aria-label="Tampilkan password">${eye}</button></div></label>
   <button class="lg-submit" type="submit" id="loginBtn">Masuk</button>
  </form>
  <div class="lg-divider"><span>atau</span></div>
  <button class="lg-link" id="forgotBtn" type="button">Lupa password?</button>
  <button class="lg-ghost" id="signUpBtn" type="button">Daftar akun baru</button>
  ${installBtnHTML('lg-ghost')}
  <p class="lg-foot">Akun baru perlu diaktifkan Admin sebelum dapat digunakan.</p>
 </div></section>`);
 $('#pwToggle').addEventListener('click',()=>{const i=$('#password');const show=i.type==='password';i.type=show?'text':'password';$('#pwToggle').setAttribute('aria-label',show?'Sembunyikan password':'Tampilkan password')});
 $('#loginForm').addEventListener('submit',async e=>{e.preventDefault();const email=$('#email').value.trim(),password=$('#password').value;if(!email||!password){toast('Isi email dan password.',true);return}const btn=$('#loginBtn');btn.disabled=true;btn.textContent='Memproses…';try{const {error}=await sb.auth.signInWithPassword({email,password});if(error)throw error;await start()}catch(ex){toast(ex.message,true);btn.disabled=false;btn.textContent='Masuk'}});
 $('#forgotBtn').addEventListener('click',async()=>{const email=$('#email').value.trim();if(!email){toast('Isi email dulu, lalu tekan Lupa password.',true);return}const {error}=await sb.auth.resetPasswordForEmail(email,{redirectTo:location.href.split('?')[0].split('#')[0]});toast(error?error.message:'Link reset password sudah dikirim ke email Anda.',!!error)});
 $('#signUpBtn').addEventListener('click',async()=>{const email=$('#email').value.trim(),password=$('#password').value;if(!email||password.length<6){toast('Isi email dan password minimal 6 karakter.',true);return}const {error}=await sb.auth.signUp({email,password,options:{emailRedirectTo:location.href.split('?')[0]}});toast(error?error.message:'Pendaftaran diproses. Minta Admin mengaktifkan akun.',!!error)});
}
/* v098: server yang lambat tidak lagi membuat layar berhenti di "Memuat aplikasi".
   Setelah 6 detik muncul keterangan, lalu aplikasi mencoba lagi sendiri dengan jeda yang makin panjang.
   Data lain baru diminta setelah akun terbaca, supaya server yang sedang penuh tidak ditambah beban. */
const batas=(p,ms)=>{let t;return Promise.race([p,new Promise((_,no)=>{t=setTimeout(()=>{const e=Error('Server belum menjawab.');e.macet=true;no(e)},ms)})]).finally(()=>clearTimeout(t))};
const macet=e=>!!e&&navigator.onLine!==false&&(e.macet||isTimeout(e)||netDown(e)||e.name==='AuthRetryableFetchError'||/^(PGRST00\d|53\d\d\d|57P0\d|08\d\d\d)$/.test(e.code||'')||!e.code&&/timeout|timed out|upstream|gateway|unavailable|connection|kesalahan server|50[234]|52\d/i.test(e.message||''));
function tungguView(){
 if($('#tungguServer'))return;
 let k=0;try{for(const key of Object.keys(localStorage))if(key.startsWith('tsiSO_draft_'))k+=draftPending(key.slice(12))}catch(e){}
 wrap(`<section class="lg-bg" id="tungguServer"><div class="lg-card"><div class="lg-brand"><img class="lg-logo" src="logo.png" alt="Tigalapan"/><div><strong>Tigalapan Indonesia</strong><span>Stock Opname System</span></div></div><h1 class="lg-title">Server sedang sibuk</h1><p class="lg-sub" role="status">Akun Anda tetap masuk. Aplikasi mencoba lagi sendiri dan terbuka begitu server menjawab.${k?` <b>${n(k)} hitungan</b> yang belum terkirim masih aman di perangkat ini.`:''}</p><button class="lg-submit" type="button" id="tungguLagi">Coba lagi sekarang</button></div></section>`);
 $('#tungguLagi').onclick=()=>location.reload();
}
async function sampaiTerjawab(minta,ms){
 for(let i=0;;i++){
  try{return await batas(minta(),ms)}catch(ex){if(!macet(ex))throw ex}
  tungguView();await sleep(Math.min(20000,3000*(i+1))+Math.random()*3000);
 }
}
let mulaiSedang=null;
const start=()=>mulaiSedang||(mulaiSedang=mulai().finally(()=>{mulaiSedang=null}));
async function mulai(){
 sessLeaving=false;const lambat=setTimeout(()=>{if(!state.me)tungguView()},6000);
 try{
 const {data:{session},error}=await sampaiTerjawab(async()=>{const r=await sb.auth.getSession();if(!r.data?.session&&r.error&&hasLogin()&&macet(r.error))throw r.error;return r},15000);
 clearTimeout(lambat);
 if(!session){if(hasLogin()&&netDown(error))return offlineView();loginView();return}
 const lambat2=setTimeout(()=>{if(!state.me)tungguView()},6000);
 state.page='dashboard';
  try{state.me=await sampaiTerjawab(()=>silently(()=>rpc('me')),20000)}finally{clearTimeout(lambat2)}
  state.stores=state.me.stores||[];state.store=state.me.store_code||state.stores[0]?.code||'';shell();hppInit();await render();startPresence();startSync();startV50()}
 catch(ex){clearTimeout(lambat);if(netDown(ex))return offlineView();if(/^PGRST30/.test(ex.code||''))return loginView('Sesi berakhir. Silakan masuk lagi.');loginView('Login berhasil, tetapi '+ex.message);toast(ex.message,true)}
}
const PAGE={
 dashboard:['Dashboard','Ringkasan operasional Stock Opname'],
 schedule:['SO Schedule','Jadwal Partial dan Grand Stock Opname per toko'],
 count:['SO Counting','Hitung stok per posisi di desktop, tablet, atau smartphone'],
 coverage:['Cakupan Item','Item mana yang sudah dan belum di-SO di setiap toko'],
 tracking:['Tracking SO','Riwayat fisik, petugas, tanggal, status dan item dilewati per toko'],
 repeat:['Selisih Berulang','Item yang selisih lagi setelah pernah di-SO: tanggal SO, PIC, alasan, dan catatan berulang'],
 validation:['Validasi SPV','Review hasil counting toko, validasi selisih, lalu approve SO'],
 export:['Export & Pembersihan','Export hasil SO APPROVED ke CSV, lalu bersihkan detail dari database'],
 hpp:['Nilai HPP','HPP per item dan nilai persediaan. Hanya terlihat oleh akun Master yang diberi izin HPP'],
 upload:['Upload Inventory','Ganti inventory aktif toko. System qty SO yang berjalan ikut diperbarui sampai SUBMITTED'],
 ba:['Berita Acara','Approval berjenjang SPV lalu Manager, dan checklist adjustment per BA'],
 admin:['Manajemen Akses','Aktivasi user, SPV Mapping per toko, dan audit aktivitas'],
 summary:['Ringkasan SO','Hasil perhitungan SO (ringkasan) dan link detail di Google Drive'],
 versions:['Versi Aplikasi','Versi aplikasi yang dipakai setiap toko dan perangkat'],
 drive:['Arsip Google Drive','Export otomatis hasil SO ke Google Drive lalu bersihkan detail dari database']};
// Store: Dashboard, Schedule (lihat), Counting, Upload. SPV: semua kecuali Manajemen Akses. Admin: semua.
function menu(){const p=state.me.role;return [
 ['dashboard','Dashboard','⌂','MAIN'],
 ['schedule','SO Schedule','▦','STOCK OPNAME'],
 ['count','Counting','☑','STOCK OPNAME'],
 ['coverage','Cakupan Item','◎','STOCK OPNAME'],
 ['tracking','Tracking SO','◷','STOCK OPNAME'],
 ['repeat','Selisih Berulang','⚠','STOCK OPNAME'],
 ...(p!=='store'?[['validation','Validasi SPV','✓','STOCK OPNAME']]:[]),
 ...(p!=='store'?[['ba','Berita Acara','§','STOCK OPNAME']]:[]),
 ['upload','Upload Inventory','⇧','INVENTORY & PLANNING'],
 ...(state.hpp?[['hpp','Nilai HPP','Rp','INVENTORY & PLANNING']]:[]),
 ...(p!=='store'?[['export','Export & Pembersihan','⤓','REPORT & SETTINGS']]:[]),
 ...(p!=='store'?[['drive','Arsip Google Drive','☁','REPORT & SETTINGS']]:[]),
 ...(p!=='store'?[['versions','Versi Aplikasi','⟳','REPORT & SETTINGS']]:[]),
 ...(p==='admin'?[['admin','Manajemen Akses','⚙','REPORT & SETTINGS']]:[])]}
function shell(){
 wrap(`<div class="progress" id="progress"><i></i></div><section class="app${innerWidth>900&&innerWidth<=1100?' collapsed':''}" id="app">
 <aside class="sidebar">
  <div class="side-head"><div class="brand-card"><img class="logo-img" src="logo.png" alt="Tigalapan OPR Division"/><div class="brand-text"><strong>TIGALAPAN</strong><small>STOCK OPNAME SYSTEM</small></div></div><button class="collapse" id="collapseBtn" title="Perkecil / perbesar menu">‹</button></div>
  <nav class="nav" id="nav"></nav>
  <div class="side-foot"><div class="avatar">${escapeHTML(ini(state.me.name||state.me.email))}</div><div class="who"><strong title="${escapeHTML(state.me.email)}">${escapeHTML(state.me.name||state.me.email)}</strong><small>${ROLE_LABEL[state.me.role]} · ${state.me.role==='store'?escapeHTML(labelStore(state.me.store_code)):'Semua area'}</small></div></div>
 </aside>
 <main class="main">
  <header class="topbar"><div class="titles"><h1 id="topTitle"></h1><p id="topSubtitle"></p></div>
   <div class="top-actions"><div class="presence-wrap"><button class="btn pill" data-act="presence-toggle" title="Siapa yang sedang aktif">👥 <b id="presN">0</b> aktif</button><div class="presence-panel hidden" id="presPanel"></div></div><span class="sys" id="sysPill"><i></i>System Online</span><button class="btn pill" data-act="refresh" title="Muat ulang data dari server">↻ Refresh</button>${isAdmin()?'<button class="btn pill ghost" data-act="app-reset" title="Muat ulang seluruh aplikasi">⟲ Reset</button>':''}${installBtnHTML('btn pill')}<button class="btn pill ghost" data-act="logout">Keluar</button></div>
  </header>
  <div class="content" id="content"></div>
 </main></section><nav class="tabbar" id="tabbar" aria-label="Menu utama"></nav>`);
 $('#collapseBtn').onclick=()=>$('#app').classList.toggle('collapsed');
 watchTopbar();
}
// Refresh: bersihkan cache di memori, muat ulang profil, toko, dan dashboard dari server
async function softRefresh(){
 invalidateReportCache();snaps.clear();trackCache.clear();trackOpt.clear();
 state.builder=null;
 if(state.validation)state.validation.data=null;
 if(state.cov)state.cov.data=null;
 if(state.count)state.count.data=null;
 const me=await rpc('me');state.me=me;state.stores=me.stores||[];
 if(!state.stores.some(x=>x.code===state.store))state.store=me.store_code||state.stores[0]?.code||'';
 await refreshDashboard();
}
ACT['refresh']=async()=>{awetCache.clear();nilaiD.at=0;warnaCache.clear();semuaData=null;try{await softRefresh();if(await render()!==false)toast('Data diperbarui dari server')}catch(ex){showErr(ex)}};
ACT['app-reset']=()=>{location.reload()};
ACT['logout']=async()=>{sessLeaving=true;$('#appSheet')?.remove();covLiveStop();stopPresence();stopSync();stopV50();leaveCountChannel();invalidateReportCache();snaps.clear();trackCache.clear();trackOpt.clear();hppHapus();await sb.auth.signOut();state.me=null;loginView()};
function updateNav(){const el=$('#nav');if(!el)return;let last='',html='';const b=state.badges;
 for(const [id,title,icon,section] of menu()){
  if(section!==last){html+=`<div class="nav-sec">${section}</div>`;last=section}
  const cnt=b[id]?`<b class="nbadge">${n(b[id])}</b>`:'';
  html+=`<button data-page="${id}" class="${state.page===id?'active':''}" title="${title}"><span class="ico">${TAB_ICON[id]?tabSvg(id):icon}</span><span class="lbl">${title}</span>${cnt}</button>`;
 }
 el.innerHTML=html;
 paintTabbar();
 paintNavPresence();
 el.querySelectorAll('[data-page]').forEach(b2=>b2.onclick=()=>goPage(b2.dataset.page));
}
/* ---------- v92: halaman yang pernah dibuka tampil seketika ----------
   Saat pindah menu, tampilan terakhir halaman itu disimpan di memori. Bila dibuka lagi dengan pilihan yang sama, tampilan
   itu muncul dulu sementara data terbaru dimuat, lalu diganti. Hanya di memori tab; dihapus saat keluar atau ada perubahan. */
const SNAP_MS=600000,snaps=new Map();let snapReady='';
const SNAP_KEY={dashboard:()=>[state.dash.tab,state.dash.store,state.dash.type,state.dash.range],schedule:()=>[state.sch.store,typeTabs().sch],
 coverage:()=>{const c=state.cov,g=c.g;return [c.store,c.tab,c.filter,c.search,c.offset,c.skipMode,g.cycle,g.team,g.filter,g.search,g.offset,g.put]},
 tracking:()=>[trackArgs()],repeat:()=>[state.repeat.store,state.repeat.search,state.repeat.min,state.repeat.offset],validation:()=>[state.validation.status,state.validation.listQ,typeTabs().val],
 ba:()=>[state.ba?.status,state.ba?.store,typeTabs().ba],drive:()=>[],versions:()=>[]};
const snapKey=p=>JSON.stringify([state.me?.id,SNAP_KEY[p]()]);
function snapSimpan(){
 const p=state.page;if(snapReady!==p||!SNAP_KEY[p]||state.validation.open||state.ba?.open||state.ba?.gab)return;
 const html=$('#content')?.innerHTML||'';if(html.length<900000&&!html.includes('loading-card'))snaps.set(p,{key:snapKey(p),html,at:Date.now()});
}
function snapTampil(p){
 const x=snaps.get(p);if(!x||!SNAP_KEY[p]||Date.now()-x.at>SNAP_MS||x.key!==snapKey(p)||state.validation.open||state.ba?.open||state.ba?.gab)return false;
 const el=$('#content');el.innerHTML=x.html;el.classList.add('segar');return true;
}
async function goPage(page){if(page!==state.page)snapSimpan();state.page=page;state.validation.open=false;if(state.ba)Object.assign(state.ba,{open:null,gab:null,gabV:null});state.count.open=false;state.count.sel=new Set();await render()}
const loadingHTML=(t='Memuat data…')=>`<div class="card loading-card"><span class="spinner"></span>${t}</div>`;
async function render(){
 if(!state.me)return;
 if(state.page!=='count')leaveCountChannel();
 navPush();
 const m=PAGE[state.page]||PAGE.dashboard;$('#topTitle').textContent=m[0];$('#topSubtitle').innerHTML=`<span>${escapeHTML(m[1])}</span>`;
 const quiet=!!state.quiet,page=state.page;let ok=true,lama=false;state.quiet=false;snapReady='';
 if(!quiet){$('#content').classList.remove('segar');lama=snapTampil(page);if(!lama)$('#content').innerHTML=loadingHTML();scrollTo(0,0)}
 try{
  updateNav();loadBadges().then(updateNav);state.cov.g.openAt=0;
  if(state.page==='dashboard')await showDashboard();
  if(state.page==='schedule')await showSchedule();
  if(state.page==='count')await showCount();
  if(state.page==='coverage')await showCoverage();
  if(state.page==='tracking')await showTracking();
  if(state.page==='repeat')await showRepeat();
  if(state.page==='validation')await showValidation();
  if(state.page==='ba')await showBA();
  if(state.page==='export')await showExport();
  if(state.page==='upload')await showUpload();
  if(state.page==='hpp')await showHpp();
  if(state.page==='admin')await showAdmin();
  if(state.page==='summary')await showSummary();
  if(state.page==='versions')await showVersions();
  if(state.page==='drive')await showDrive();
  if(!state.me)return;
  $('#content').classList.remove('segar');snapReady=page;markFresh();
 }catch(ex){
  if(ex?.stale||!state.me||(page!==state.page&&state.page!=='summary'))return;
  // Penyegaran otomatis yang gagal tidak menghapus data yang sudah tampil.
  $('#content').classList.remove('segar');
  if(!quiet&&!lama||$('#content .loading-card'))$('#content').innerHTML=`<div class="card"><div class="note warning">${escapeHTML(errText(ex))}</div><div class="row">${btn('Coba lagi','refresh','outline')}</div></div>`;
  showErr(ex);ok=false;
 }
 const pill=$('#sysPill');if(pill){pill.classList.toggle('off',!state.online);pill.lastChild.textContent=state.online?'System Online':'Koneksi terputus'}
 updatePresence();
 return ok;
}
// v57: ambil hanya data yang dipakai (seperti DSO). Bila SQL 057 belum ada atau gagal, kembali ke cara lama.
let v57List=true,v57Badges=true,v57Links=true;
async function listSOMinta({store=null,open=false,from=null,to=null}={}){
 if(v57List){
  try{return (await rpc('schedule_window',{p_store:store||null,p_open:open,p_from:from||null,p_to:to||null}))||[]}
  catch(e){if(!e.code||isTimeout(e))throw e;if(g51Missing(e))v57List=false}
 }
 return (await rpc('schedule_list',{p_store:store||null}))||[];
}
/* v94: daftar SO yang sama dalam 8 detik dipakai bersama (menu berpindah cepat, atau dua bagian halaman meminta bersamaan).
   Dibuang setiap ada perubahan dari perangkat ini maupun perangkat lain. */
const soCache=new Map();
async function listSO(o={}){
 const k=JSON.stringify([o.store||'',!!o.open,o.from||'',o.to||'']),hit=soCache.get(k);
 let q=hit&&Date.now()-hit.at<8000?hit.q:null;
 if(!q){q=listSOMinta(o);const x={at:Date.now(),q};soCache.set(k,x);q.catch(()=>{if(soCache.get(k)===x)soCache.delete(k)})}
 const rows=(await q).map(x=>({...x}));
 await isiNomor(rows);
 return rows;
}
/* v94: nomor SO tetap (SQL 094). Sebelumnya nomor dihitung ulang di layar dari daftar SO yang belum selesai, jadi bergeser
   setiap ada SO yang diproses, di-Approve, atau dihapus. Tanpa SQL 094 cara lama tetap dipakai. */
const nomorSO=new Map(),nomorKey=r=>r.id+'|'+(r.planned_date||'');let nomorState=null;
async function isiNomor(rows){
 if(nomorState===false)return;
 const minta=[...new Set(rows.filter(r=>r.id&&!nomorSO.has(nomorKey(r))).map(r=>r.id))];if(!minta.length)return;
 try{
  const d=(await rpc('so_nomor',{p_cycles:minta}))||{};nomorState=true;
  for(const r of rows){const x=d[r.id];if(x)nomorSO.set(nomorKey(r),x)}
 }catch(e){if(rpcMissing(e,'so_nomor')){nomorState=false;state.online=true}}
}
async function badgeCounts(store){
 if(v57Badges){
  try{return await reportRpc('badges',store?{p_store:store}:{})}
  catch(e){if(!e.code||isTimeout(e))throw e;if(g51Missing(e))v57Badges=false}
 }
 return reportRpc('kpi',store?{p_store:store}:{});
}
let badgeAt=0;
async function loadBadges(){if(silentNow&&state.badges&&Date.now()-badgeAt<45000)return;badgeAt=Date.now();try{const k=await badgeCounts('');state.badges={schedule:k.so_scheduled+k.so_running,count:k.so_running+k.so_scheduled,validation:k.so_submitted}}catch(e){state.badges={}}}
function storeOptions(sel,all){return `${all?'<option value="">Semua Store</option>':''}${state.stores.map(s=>`<option value="${escapeHTML(s.code)}" ${s.code===sel?'selected':''}>${escapeHTML(s.name)}</option>`).join('')}`}
// v94: penyegaran di belakang layar tidak meminta ringkasan semua toko lagi bila yang ada masih baru (halaman selain Dashboard).
let dashAt=0;
async function refreshDashboard(boleh=0){if(state.dashboard?.length&&Date.now()-dashAt<(silentNow&&state.page!=='dashboard'?120000:boleh))return;const res=await reportRpc('dashboard');state.dashboard=res.stores||[];dashAt=Date.now()}

/* ---------- Tracking SO: dapat dibuka Store (hanya tokonya), SPV (toko binaan), Admin (semua toko) ---------- */
const TRACK_MONTHS=['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'];
function trackDateTime(x){if(!x)return '—';const d=new Date(x);return Number.isNaN(d.getTime())?'—':d.toLocaleString('id-ID',{timeZone:'Asia/Makassar',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}).replace('.',':')+' WITA'}
function trackOptionValues(values,sel,allLabel){return `<option value="">${escapeHTML(allLabel)}</option>`+(values||[]).map(v=>`<option value="${escapeHTML(v)}" ${v===sel?'selected':''}>${escapeHTML(v)}</option>`).join('')}
const trackNum=v=>v===null||v===undefined?'—':n(v);
/* v92: kerangka dan filter tampil seketika; hanya bagian hasil yang menunggu server. Hasil yang sama disimpan 5 menit di
   memori lalu diperbarui di belakang layar. Rentang awal 30 hari supaya server tidak membaca seluruh riwayat. */
const TRACK_CEPAT=[['7','7 hari'],['30','30 hari'],['','Semua tanggal']],trackCache=new Map(),trackOpt=new Map();let trackSeq=0;
function trackRentang(t,k){t.cepat=k;t.to='';t.from='';if(k){const d=new Date();d.setDate(d.getDate()-Number(k)+1);t.from=iso(d);t.to=iso(new Date())}}
const trackArgs=(o=0)=>{const t=state.tracking;return {p_store:t.store||'',p_search:t.search,p_category:t.category,p_color:t.color,
   p_start:t.from||null,p_end:t.to||null,p_month:t.month?Number(t.month):null,p_year:t.year?Number(t.year):null,p_type:t.kind,p_offset:t.offset+o,p_limit:50}};
function trackAmbil(args){
 const k=JSON.stringify(args),hit=trackCache.get(k);
 if(hit?.req)return hit.req;
 const req=rpc('tracking_page',args).then(d=>{if(d.version!==44)throw Error('Jalankan SQL Migrasi 042 sebelum membuka Tracking SO.');if(trackCache.size>30)trackCache.delete(trackCache.keys().next().value);if(trackCache.get(k)?.req===req)trackCache.set(k,{d,at:Date.now()});return d},ex=>{if(trackCache.get(k)?.req===req){if(hit)trackCache.set(k,hit);else trackCache.delete(k)}throw ex});
 trackCache.set(k,{...(hit||{}),req});return req;
}
const trackAda=args=>{const h=trackCache.get(JSON.stringify(args));return h?.d&&Date.now()-h.at<300000?h:null};
async function trackPilihan(store){
 const h=trackOpt.get(store);if(h&&Date.now()-h.at<1800000)return h.d;
 const d=await rpc('tracking_filters',{p_store:store});trackOpt.set(store,{d,at:Date.now()});return d;
}
function trackFilterHTML(t,o){return `<div class="card track-filter-card">
  <div class="card-head"><div><h3>Tracking SO per Item</h3><p class="muted small">Lihat kapan item dihitung/dilewati, toko, petugas, hasil dan alasan. Filter dapat digabung.</p></div></div>
  <div class="track-cepat" role="group" aria-label="Rentang tanggal">${TRACK_CEPAT.map(([k,l])=>`<button class="tab ${t.cepat===k?'on':''}" data-act="track-cepat" data-v="${k}" aria-pressed="${t.cepat===k}">${l}</button>`).join('')}</div>
  <div class="track-filter-grid">
   <label>Toko${state.me.role==='store'?`<div class="track-readonly">${escapeHTML(labelStore(t.store))}</div>`:`<select id="trackStore" class="input select" data-change="track-store">${storeOptions(t.store,true)}</select>`}</label>
   <label>Cari Nama Item<input class="input" id="trackSearch" maxlength="120" placeholder="Nama item / ukuran" value="${escapeHTML(t.search)}"/></label>
   <label>Kategori<select class="input select" id="trackCategory">${trackOptionValues(o.categories,t.category,'Semua kategori')}</select></label>
   <label>Warna<select class="input select" id="trackColor">${trackOptionValues(o.colors,t.color,'Semua warna')}</select></label>
   <label>Dari Tanggal<input type="date" id="trackFrom" class="input" value="${escapeHTML(t.from)}"/></label>
   <label>Sampai Tanggal<input type="date" id="trackTo" class="input" value="${escapeHTML(t.to)}"/></label>
   <label>Bulan<select id="trackMonth" class="input select"><option value="">Semua bulan</option>${TRACK_MONTHS.map((x,i)=>`<option value="${i+1}" ${t.month===String(i+1)?'selected':''}>${x}</option>`).join('')}</select></label>
   <label>Tahun<input id="trackYear" class="input" type="number" min="2000" max="2100" placeholder="Semua tahun" value="${escapeHTML(t.year)}"/></label>
   <label>Jenis Aktivitas<select id="trackKind" class="input select"><option value="ALL" ${t.kind==='ALL'?'selected':''}>Fisik dan Lewati</option><option value="FISIK" ${t.kind==='FISIK'?'selected':''}>Dihitung Fisik</option><option value="LEWATI" ${t.kind==='LEWATI'?'selected':''}>Dilewati</option></select></label>
  </div>
  <div class="row track-actions">${btn('Terapkan Filter','track-apply','primary')}${btn('Reset Filter','track-reset','outline')}</div>
 </div>`}
function trackHasilHTML(d){
 const t=state.tracking,sm=d.summary||{},rows=d.items||[];
 const kind=(r)=>r.kind==='LEWATI'?'<span class="chip orange">Dilewati</span>':`<span class="chip ${r.status==='APPROVED'?'green':'blue'}">${r.status==='APPROVED'?'Hasil Fisik':escapeHTML(r.status||'Fisik')}</span>`;
 const detail=(r)=>r.kind==='LEWATI'
  ?`<div><b>Alasan Lewati:</b> ${escapeHTML(r.reason||'—')}</div><div><b>Dikonfirmasi oleh:</b> ${escapeHTML(r.actor||'—')}</div><div class="small muted">Item ini bukan hasil hitung fisik, tidak membuat selisih atau BA.</div>`
  :`<div class="track-meta"><span>Display: <b>${trackNum(r.display)}</b></span><span>Reject: <b>${trackNum(r.reject)}</b></span><span>Rak Utama: <b>${trackNum(r.rak_utama)}</b></span><span>Rak Cadangan: <b>${trackNum(r.rak_cadangan)}</b></span><span>Tim: <b>${escapeHTML(r.team||'—')}</b></span></div>
    <div><b>Petugas pembuka SO:</b> ${escapeHTML(r.started_by||'—')}</div><div><b>Terakhir input/edit:</b> ${escapeHTML(r.actor||'—')}</div>
    <div><b>Approved SPV:</b> ${escapeHTML(r.approved_by||'—')} · ${trackDateTime(r.approved_at)}</div>
    <div><b>Alasan Store:</b> ${escapeHTML(r.store_note||'—')}</div><div><b>Alasan SPV:</b> ${escapeHTML(r.spv_note||'—')}</div>
    <div class="small muted">Referensi SO: ${escapeHTML(r.reference||'—')}</div>`;
 const cards=[['Aktivitas',sm.total],['Dihitung Fisik',sm.fisik],['Dilewati',sm.lewati],['Tally Approved',sm.tally],['Selisih Approved',sm.selisih]];
 return `<div class="mini-row">${cards.map(([label,num],i)=>`<div class="mini ${i===2?'o':'g'}"><small>${label}</small><b>${n(num)}</b></div>`).join('')}</div>
 ${d.missing_archive_cycles?`<div class="note warning">Ada ${n(d.missing_archive_cycles)} SO terarsip yang detail itemnya sudah dibersihkan sebelum fitur Tracking. Rincian item lamanya tidak dapat direkonstruksi secara pasti; laporan ini tidak membuat data perkiraan.</div>`:''}
 <div class="card"><div class="card-head"><h3>Riwayat Aktivitas Item</h3><span class="muted small">${n(d.total_filtered)} hasil sesuai filter · 50 baris per halaman</span></div>
 <div class="tablewrap"><table class="track-table"><thead><tr><th>Waktu (WITA)</th><th>Toko</th><th>Nama Item</th><th>Kategori / Warna</th><th>Jenis</th><th class="num">Sistem</th><th class="num">Aktual</th><th class="num">Selisih</th><th>Pengguna</th><th>Rincian</th></tr></thead><tbody>
 ${rows.map(r=>`<tr><td class="track-time">${trackDateTime(r.at)}</td><td>${escapeHTML(r.store_name||r.store_code)}</td><td class="track-name">${escapeHTML(r.name)}</td><td>${escapeHTML(r.category||'—')}<span class="track-color">${escapeHTML(r.color||'—')}</span></td><td>${kind(r)}</td><td class="num">${trackNum(r.system)}</td><td class="num">${trackNum(r.actual)}</td><td class="num">${r.difference===null||r.difference===undefined?'—':signed(r.difference)}</td><td>${escapeHTML(r.actor||'—')}</td><td><details class="track-details"><summary>Lihat</summary><div class="track-detail-box">${detail(r)}</div></details></td></tr>`).join('')||'<tr><td colspan="10" class="empty">Tidak ada riwayat yang cocok dengan filter. Coba perluas rentang tanggal atau ubah kategori.</td></tr>'}
 </tbody></table></div>
 <div class="pager"><span class="small muted">${n(d.total_filtered?t.offset+1:0)}–${n(Math.min(t.offset+50,d.total_filtered))} dari ${n(d.total_filtered)} aktivitas</span><div class="row">${btn('← Sebelumnya','track-prev','outline')}${btn('Berikutnya →','track-next','outline')}</div></div>
 <p class="small muted">Catatan: petugas yang tampil adalah pengguna terakhir yang menyimpan/mengubah baris, bukan bukti identitas orang yang memegang barang. Ketika SO belum Approved, akun Store tidak dapat melihat stok sistem, angka selisih, atau hasil koreksi SPV.</p></div>`;
}
async function trackHasil(){
 const seq=++trackSeq,args=trackArgs(),ada=trackAda(args),box=()=>seq===trackSeq&&state.page==='tracking'?$('#trackHasil'):null;
 const isi=d=>{const el=box();if(!el)return;state.tracking.data=d;const buka=[...el.querySelectorAll('details[open]')].length,html=trackHasilHTML(d);
  if(el._html!==html&&!(ada&&buka)){el.innerHTML=html;el._html=html}el.classList.remove('segar');el.removeAttribute('aria-busy')};
 if(ada){isi(ada.d);if(Date.now()-ada.at<20000)return}
 else{const el=box();if(el){if(el.children.length&&!el.querySelector('.track-tunggu'))el.classList.add('segar');else el.innerHTML='<div class="card track-tunggu"><i></i><i></i><i></i><i></i><i></i><span class="muted small">Memuat riwayat…</span></div>';el.setAttribute('aria-busy','true')}}
 try{isi(await (ada?silently(()=>trackAmbil(args)):trackAmbil(args)))}
 catch(ex){const el=box();if(!el)return;el.classList.remove('segar');if(ada)return;el.innerHTML=`<div class="card"><div class="note warning">${escapeHTML(errText(ex))}</div><div class="row">${btn('Coba lagi','track-ulang','outline')}</div></div>`;throw ex}
}
async function showTracking(){
 const live=viewTicket(),t=state.tracking;
 if(t.cepat===undefined)trackRentang(t,'30');
 if(state.me.role==='store')t.store=state.me.store_code;
 else if(t.store&&!state.stores.some(x=>x.code===t.store))t.store='';
 const store=t.store||'',o=trackOpt.get(store)?.d||{},sama=$('#trackHasil')&&$('#content').classList.contains('segar');
 if(sama)$('.track-filter-card').outerHTML=trackFilterHTML(t,o);
 else $('#content').innerHTML=trackFilterHTML(t,o)+`<div id="trackHasil"></div>`+` <div class="card"><div class="card-head"><div><h3>Riwayat dari SO yang sudah dibersihkan</h3><p class="muted small">Memakai filter toko, nama, kategori, warna, dan tanggal di atas. Dimuat hanya saat tombol ditekan.</p></div>${btn('Tampilkan dari arsip','trackarc-open','outline')}</div><div id="trackArc"></div></div>`;
 $('#content').classList.remove('segar');
 const pil=trackPilihan(store).then(d=>{try{live()}catch(e){return}
  for(const [id,k,v,l] of [['#trackCategory','category',d.categories,'Semua kategori'],['#trackColor','color',d.colors,'Semua warna']]){const el=$(id);if(!el||document.activeElement===el)continue;const kini=el.value||t[k];el.innerHTML=trackOptionValues(v,kini,l)}});
 const [h,f]=await Promise.allSettled([trackHasil(),pil]);
 if(h.status==='rejected'){live();throw STALE_OK(h.reason)}
 if(f.status==='rejected')showErr(f.reason);
}
const STALE_OK=ex=>{showErr(ex);return STALE}; // pesan sudah tampil di tempat hasil
ACT['track-ulang']=()=>trackHasil();
ACT['track-cepat']=async el=>{const t=state.tracking;t.month='';t.year='';trackBaca(t);trackRentang(t,el.dataset.v);t.offset=0;await showTracking()};
// Halaman berikutnya mulai dimuat saat tombolnya didekati.
for(const ev of ['pointerover','touchstart'])document.addEventListener(ev,e=>{
 if(state.page!=='tracking'||!e.target.closest?.('[data-act="track-next"]'))return;
 const a=trackArgs(50);if(a.p_offset<Number(state.tracking.data?.total_filtered||0)&&!trackAda(a))silently(()=>trackAmbil(a)).catch(()=>{});
},{passive:true});
function trackBaca(t){
 t.search=$('#trackSearch')?.value.trim()||'';
 t.category=$('#trackCategory')?.value||'';t.color=$('#trackColor')?.value||'';t.kind=$('#trackKind')?.value||'ALL';
}
ACT['track-apply']=async()=>{
 const t=state.tracking,dari=$('#trackFrom')?.value||'',sampai=$('#trackTo')?.value||'';trackBaca(t);
 t.month=$('#trackMonth')?.value||'';t.year=$('#trackYear')?.value||'';t.offset=0;
 // Bulan/tahun dipilih sementara rentang cepat masih aktif: rentang cepat dilepas agar tidak bertabrakan.
 if((t.month||t.year)&&dari===t.from&&sampai===t.to&&t.cepat)trackRentang(t,'');
 else if(dari!==t.from||sampai!==t.to){if(dari&&sampai&&dari>sampai)throw Error('Tanggal awal tidak boleh setelah tanggal akhir.');t.from=dari;t.to=sampai;t.cepat=dari||sampai?'x':''}
 await showTracking();
};
ACT['track-reset']=async()=>{const t=state.tracking;Object.assign(t,{search:'',category:'',color:'',month:'',year:'',kind:'ALL',offset:0});trackRentang(t,'30');await showTracking()};
CHG['track-store']=async el=>{const t=state.tracking;t.store=el.value;t.offset=0;t.category='';t.color='';await showTracking()};
ACT['track-prev']=async()=>{const t=state.tracking;t.offset=Math.max(0,t.offset-50);await trackHasil()};
ACT['track-next']=async()=>{const t=state.tracking;if(t.offset+50>=Number(t.data?.total_filtered||0))return;t.offset+=50;await trackHasil()};

/* ---------- Dashboard ---------- */
function accuracyOf(k){
 const sku=k.appr_total>0?k.appr_tally/k.appr_total:null;
 const qty=k.appr_sys_qty>0?Math.max(0,1-k.appr_abs_qty/k.appr_sys_qty):(k.appr_total>0&&k.appr_abs_qty===0?1:null);
 const val=k.appr_sys_value>0?Math.max(0,1-k.appr_abs_value/k.appr_sys_value):null;
 return{sku,qty,val};
}
const accOf=r=>accuracyOf(r);
/* ---------- v69: setiap akurasi ditampilkan by SKU dan by QTY ---------- */
const L_SKU='Akurasi by SKU',L_QTY='Akurasi by QTY';
const PA=v=>v==null?'—':P(v<1?Math.min(v,.999):1); // 100% hanya bila benar-benar tanpa selisih
const accCell=(v,sub='')=>`<td class="num">${PA(v)}${barHTML(v)}${sub?`<small class="acc-sub">${sub}</small>`:''}</td>`;
/* ---------- v76: jumlah di balik setiap akurasi. Pcs sistem tidak dikirim server ke akun toko. ---------- */
// Card: tiga baris (dasar hitungan, cocok, selisih). Tabel: versi dua baris yang lebih pendek.
const subSku=(cocok,dinilai)=>Number(dinilai)?`<i><strong>${n(dinilai-cocok)}</strong> item selisih</i><i>dari ${n(dinilai)} item</i>`:'item cocok / item dihitung';
const subSkuT=(cocok,dinilai)=>Number(dinilai)?`<i>Cocok ${n(cocok)} / ${n(dinilai)} item</i><i>Selisih <strong>${n(dinilai-cocok)}</strong> item</i>`:'';
function subQty(x){
 if(!x||x.sys==null)return'pcs selisih dibanding stok sistem';
 const a=Number(x.abs)||0,net=x.net==null?null:Number(x.net);
 return`<i>Stok sistem ${n(x.sys)} pcs</i><i>Selisih <strong>${n(a)}</strong> pcs</i>${net==null?'':`<i>Kurang ${n((a-net)/2)} · Lebih ${n((a+net)/2)}</i>`}`;
}
const subQtyT=x=>!x||x.sys==null?'':`<i>Sistem ${n(x.sys)} pcs</i><i>Selisih <strong>${n(Number(x.abs)||0)}</strong> pcs</i>`;
const apprQty=k=>k.appr_total>0?{sys:k.appr_sys_qty,abs:k.appr_abs_qty}:null;
let g69State=null; // false = SQL 069 belum dijalankan
// {id:{sku,qty}} untuk beberapa SO. Tanpa SQL 069 hasilnya kosong dan by QTY tampil "—".
async function accSQ(ids){
 const o={};if(g69State===false)return o;
 for(let i=0;i<ids.length;i+=200){
  try{Object.entries(await rpc('accuracy_sq',{p_cycles:ids.slice(i,i+200)})).forEach(([k,v])=>o[k]={...v,sku:v.dinilai?v.tally/v.dinilai:null});g69State=true}
  catch(ex){if(!rpcMissing(ex,'accuracy_sq'))throw ex;g69State=false;state.online=true;return o}
 }
 return o;
}
const accQHTML=(id,q)=>`<b data-accq="${id}">${q===undefined&&g69State!==false?'…':PA(q?.qty)}</b>`;
const accSHTML=(id,q,t)=>`<span class="acc-sub" data-accs="${id}" ${t?'data-t':''}>${(t?subQtyT:subQty)(q)}</span>`;
async function accFill(ids,keep){
 if(!ids.length)return;
 let o={};try{o=await accSQ(ids)}catch(ex){console.warn('accuracy_sq',ex?.message)}
 if(keep)ids.forEach(id=>keep[id]=o[id]??null);
 $$('[data-accq]').forEach(el=>{if(ids.includes(el.dataset.accq))el.textContent=PA(o[el.dataset.accq]?.qty)});
 $$('[data-accs]').forEach(el=>{if(ids.includes(el.dataset.accs))el.innerHTML=('t'in el.dataset?subQtyT:subQty)(o[el.dataset.accs])});
 g76Old=canManage()&&Object.values(o).some(x=>x.sys===undefined);
 const note=$('#acc69');if(note)note.innerHTML=sql69Note();
}
let g76Old=false; // true = SQL 076 belum dijalankan
const SQL76_NOTE='<div class="note warning small">Jumlah pcs di balik Akurasi by QTY belum aktif. Jalankan SQL <b>202612290076_jumlah_akurasi.sql</b> di Supabase, lalu Refresh.</div>';
const sql69Note=()=>g76Old?SQL76_NOTE:g69State===false&&canManage()?'<div class="note warning small">Akurasi by QTY belum aktif di sini. Jalankan SQL <b>202612290069_akurasi_sku_qty.sql</b> di Supabase, lalu Refresh.</div>':'';
function gridStyle(n){return `style="--n:${Math.min(Math.max(n,1),4)}"`}
function storeCard(s){const pv=s.total?Math.round(100*s.done/s.total):0;
 return `<div class="store-card st-${escapeHTML(s.status||'NONE').replace(/\s+/g,'_')}"><div class="sc-head"><div><strong>${escapeHTML(s.name)}</strong><small>${escapeHTML(s.code)} • ${escapeHTML(s.area||'')}</small></div>${chip(s.status,s.status==='BELUM SO'?'BELUM SO':undefined)}</div>
 ${s.total?`<div class="sc-line">${ring(pv,pv+'%',pv===100?'baik':'')}<span><b>${n(s.done)}</b> dari ${n(s.total)} item selesai</span></div>`:''}</div>`;
}
function analyticsRows(rows){
 return rows.map(r=>{const a=accOf(r);return `<tr><td><b>${escapeHTML(r.name)}</b><br><small class="muted">${escapeHTML(r.code)}</small></td><td>${escapeHTML(r.area||'—')}</td><td>${escapeHTML(r.spv||'—')}</td><td class="num">${n(r.so_total)}</td><td class="num">${n(r.so_approved)}</td>${accCell(a.sku,subSkuT(r.appr_tally,r.appr_total))}${accCell(a.qty,subQtyT(apprQty(r)))}${isAdmin()?`<td class="num">${PA(a.val)}</td>`:''}<td class="num">${signed(r.net_qty_diff)}</td>${isAdmin()?`<td class="num">${nilaiD.data?.hpp?rp(r.abs_value):'—'}</td>`:''}</tr>`}).join('');
}
const ringCls=p=>p==null?'kosong':p>=.95?'baik':p>=.85?'sedang':'kurang';
function barHTML(v){if(v==null)return "";const x=Math.round(v*100);return `${rel([[x,'r-isi']],'mini-bar')}`}
function areaRows(rows){
 const map=new Map();
 for(const r of rows){const k=r.area||'(Tanpa area)';if(!map.has(k))map.set(k,{area:k,stores:0,spv:new Set(),so_total:0,so_approved:0,appr_total:0,appr_tally:0,appr_sys_qty:0,appr_abs_qty:0,appr_sys_value:0,appr_abs_value:0,net_qty_diff:0,abs_value:0});
  const m=map.get(k);m.stores++;if(r.spv)m.spv.add(r.spv);['so_total','so_approved','appr_total','appr_tally','appr_sys_qty','appr_abs_qty','appr_sys_value','appr_abs_value','net_qty_diff','abs_value'].forEach(f=>m[f]+=Number(r[f])||0)}
 return [...map.values()].sort((a,b)=>a.area.localeCompare(b.area));
}
// Agregasi KPI dari baris toko (dipakai saat filter SPV/toko aktif).
const KPI_KEYS=['so_total','so_finished','so_approved','so_submitted','so_running','so_scheduled','so_overdue','sku_done','appr_total','appr_tally','appr_sys_qty','appr_abs_qty','appr_sys_value','appr_abs_value','net_qty_diff','missing_value','surplus_value','abs_value'];
function sumKpi(rows){const o={};KPI_KEYS.forEach(f=>{o[f]=rows.reduce((s,r)=>s+(Number(r[f])||0),0)});return o}
const CHART_COLORS=['#2563eb','#16a34a','#f59e0b','#dc2626','#7c3aed','#0891b2','#db2777','#65a30d','#ea580c','#475569'];
const BUCKETS=[['day','Harian'],['week','Mingguan'],['month','Bulanan'],['year','Tahunan']];
const spvOf=r=>Array.isArray(r.spv_list)&&r.spv_list.length?r.spv_list:(r.spv?[r.spv]:[]);
function bucketLabel(key,b){
 const d=new Date(key+'T00:00:00');
 if(b==='month')return d.toLocaleDateString('id-ID',{month:'short',year:'numeric'});
 if(b==='year')return String(d.getFullYear());
 return d.toLocaleDateString('id-ID',{day:'2-digit',month:'short'});
}
// Batang horizontal per toko: panjang = akurasi periode terakhir, garis kecil = tren per periode, Δ = selisih vs periode sebelumnya.
function hbarTrendHTML(series,bl){
 const W=180,H=30,cnt=bl.length;
 const all=series.flatMap(s=>s.values).filter(v=>v!=null);
 const lo=all.length?Math.min(...all):0;
 let ystep=0.25;for(const c of [0.02,0.05,0.1,0.25]){if((1-Math.max(0,Math.floor((lo-0.02)/c)*c))/c<=5){ystep=c;break}}
 const yMin=Math.max(0,Math.floor((lo-0.02)/ystep)*ystep);
 const pos=v=>Math.max(0,Math.min(1,(v-yMin)/(1-yMin)));
 const x=i=>cnt<=1?W/2:i*W/(cnt-1);
 const y=v=>H-3-(H-6)*pos(v);
 const head=`<div class="trow trow-head"><span>Toko</span><span>Akurasi periode terakhir (skala ${Math.round(yMin*100)}%–100%)</span><span class="num">Nilai</span><span class="num">Δ</span><span>Tren per periode</span></div>`;
 const rows=series.map(s=>{
  const pts=s.values.map((v,i)=>v==null?null:[i,v]).filter(Boolean);
  if(!pts.length)return '';
  const last=pts[pts.length-1][1];const prev=pts.length>1?pts[pts.length-2][1]:null;
  const dl=prev==null?null:(last-prev)*100;
  const dTxt=dl==null?'—':(dl>0.05?'▲ +':dl<-0.05?'▼ ':'● ')+(dl<-0.05||dl>0.05?dl.toFixed(1):'0.0')+' pp';
  const dCls=dl==null?'':dl>0.05?'up':dl<-0.05?'down':'';
  const poly=pts.map(([i,v])=>`${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const spark=`<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${pts.length>1?`<polyline points="${poly}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`:''}${pts.map(([i,v])=>`<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="2.6" fill="${s.color}"><title>${escapeHTML(bl[i])}: ${PA(v)}</title></circle>`).join('')}</svg>`;
  return `<div class="trow"><span class="tl" title="${escapeHTML(s.name)}"><i style="background:${s.color}"></i>${escapeHTML(s.name)}</span><div class="ttrack"><span class="tfill ${last>=.95?'ok':last>=.85?'warn':'bad'}" style="width:${(pos(last)*100).toFixed(1)}%"></span></div><b class="num">${PA(last)}</b><span class="num tdelta ${dCls}">${dTxt}</span>${spark}</div>`;
 }).join('');
 return `<div class="trend-rows">${head}${rows}</div>`;
}
// Isi tab "Grafik & Tren". Periode grafik dan filter mengikuti filter utama di atas halaman.
function chartTabHTML(d,rows,trend){
 const codes=new Set(rows.map(r=>r.code));
 const names=new Map(rows.map(r=>[r.code,r.name]));
 const tr=trend.filter(r=>codes.has(r.store_code));
 const buckets=[...new Set(tr.map(r=>r.bucket))].sort();
 const bl=buckets.map(b=>bucketLabel(b,d.bucket||'week'));
 // 1) Tren akurasi per toko, by SKU dan by QTY: semua toko tampil, tanpa garis gabungan
 const stores=rows.filter(r=>tr.some(x=>x.store_code===r.code)).map(r=>r.code);
 const series=f=>stores.map((code,i)=>({name:names.get(code),color:CHART_COLORS[i%CHART_COLORS.length],
  values:buckets.map(b=>{const x=tr.find(t=>t.store_code===code&&t.bucket===b);return x?accuracyOf(x)[f]:null})}));
 const trendCard=(f,label,rule)=>`<div class="card chart-card chart-wide"><div class="card-head"><div><h3>Tren ${label} per Toko</h3><p class="muted small">${rule} Batang = periode terakhir: hijau ≥ 95%, kuning ≥ 85%, merah &lt; 85%. Garis kecil = tren per periode, Δ = selisih dibanding periode sebelumnya.</p></div></div>${buckets.length?hbarTrendHTML(series(f),bl):'<div class="empty">Belum ada SO APPROVED pada periode ini.</div>'}</div>`;
 // 2) Volume SO approved per periode
 const vol=buckets.map(b=>tr.filter(t=>t.bucket===b).reduce((s,x)=>s+x.so_approved,0));
 const vmax=Math.max(1,...vol);
 const volHTML=buckets.length?`<div class="colchart">${vol.map((v,i)=>`<div class="col"><div class="col-bar" style="height:${Math.max(2,Math.round(v/vmax*100))}%"><span>${n(v)}</span></div><small>${escapeHTML(bl[i])}</small></div>`).join('')}</div>`:'<div class="empty">Belum ada SO APPROVED pada periode ini.</div>';
 // 3) Nilai selisih per toko (kekurangan vs kelebihan)
 const vals=rows.map(r=>({name:r.name,m:Number(r.missing_value)||0,s:Number(r.surplus_value)||0})).filter(x=>x.m>0||x.s>0).sort((x,y)=>(y.m+y.s)-(x.m+x.s));
 const vmax2=Math.max(1,...vals.map(x=>Math.max(x.m,x.s)));
 const valHTML=vals.length?vals.map(x=>`<div class="hbar-pair"><span class="hbar-l" title="${escapeHTML(x.name)}">${escapeHTML(x.name)}</span><div><div class="hbar-t"><span class="hbar-f miss" style="width:${(x.m/vmax2*100).toFixed(1)}%"></span></div><div class="hbar-t"><span class="hbar-f sur" style="width:${(x.s/vmax2*100).toFixed(1)}%"></span></div></div><small class="num">${rp(-x.m)}<br>${rp(x.s,true)}</small></div>`).join('')+'<div class="legend"><span><i style="background:#dc2626"></i>Kekurangan</span><span><i style="background:#16a34a"></i>Kelebihan</span></div>':'<div class="empty">Tidak ada nilai selisih pada periode ini.</div>';
 return `<div class="chart-grid">
  ${trendCard('sku',L_SKU,'Item cocok dibanding item dihitung.')}
  ${trendCard('qty',L_QTY,'Jumlah pcs selisih dibanding stok sistem.')}
  <div class="card chart-card"><div class="card-head"><div><h3>Volume SO Approved</h3><p class="muted small">Jumlah SO APPROVED per periode.</p></div></div>${volHTML}</div>
  ${isAdmin()?`<div class="card chart-card"><div class="card-head"><div><h3>Nilai Selisih per Toko</h3><p class="muted small">Kekurangan dan kelebihan stok pada SO yang sudah Submit atau Approved, berdasarkan HPP.</p></div></div>${nilaiD.data?.hpp?valHTML:`<div class="empty">${nilaiKet(rows)}</div>`}</div>`:''}
 </div>`;
}
// v70: semua data Dashboard diminta sekaligus, bukan satu per satu
function dashReqs(){
 const d=state.dash,[from,to]=rangeBounds(d.range);
 const spanDays=(from&&to)?(new Date(to)-new Date(from))/864e5:null;
 d.bucket=spanDays==null?'month':spanDays<=31?'day':spanDays<=180?'week':spanDays<=730?'month':'year';
 const wantChart=d.tab==='chart';
 return [
  reportRpc('kpi',{p_store:d.store||null,p_type:d.type||null,p_from:from,p_to:to}),
  reportRpc('store_analytics',{p_type:d.type||null,p_from:from,p_to:to}),
  wantChart?reportRpc('accuracy_trend',{p_type:d.type||null,p_from:from,p_to:to,p_bucket:d.bucket}):Promise.resolve([]),
  // v83: tabel perputaran hanya tambahan. Bila gagal, bagian Dashboard lain tetap tampil.
  d.tab==='kpi'?reportRpc('rotation_dashboard').catch(ex=>{if(!ex.code)throw ex;state.online=true;return null}):Promise.resolve([]),refreshDashboard()];
}
/* v099: nilai rupiah Dashboard dihitung server dari HPP dan hanya untuk akun Master (Admin) berizin HPP.
   Diminta setelah Dashboard tampil, paling sering sekali per 10 menit, dan hanya disimpan di memori tab. */
const NILAI_F=['appr_sys_value','appr_abs_value','missing_value','surplus_value','abs_value'];
let nilaiD={key:'',at:0,data:null,err:''};
const nilaiArgs=()=>{const d=state.dash,[from,to]=rangeBounds(d.range);return {p_type:d.type||null,p_from:from,p_to:to}};
const nilaiKunci=a=>state.me.id+JSON.stringify(a);
function nilaiMuat(){
 const a=nilaiArgs(),key=nilaiKunci(a);
 if(nilaiD.key===key&&nilaiD.at>Date.now()-(nilaiD.err==='gagal'?60000:600000))return;
 const lama=nilaiD.key===key?nilaiD.data:null;nilaiD={key,at:Date.now(),data:lama,err:''};
 const saya=nilaiD;
 silently(()=>reportRpc('hpp_dash',a)).then(x=>{saya.data=x},ex=>{saya.err=ex.code==='42501'?'izin':rpcMissing(ex,'hpp_dash')||rpcMissing(ex,'hpp_guard')?'sql':'gagal';if(!saya.data||saya.err==='izin')saya.data=null;if(ex.code)state.online=true})
  .then(()=>{if(nilaiD===saya&&state.me&&state.page==='dashboard')return silently(showDashboard)}).catch(()=>{});
}
function nilaiKet(rows,semua){
 const x=nilaiD;
 if(x.err==='izin')return 'Nilai rupiah belum dibuka untuk akun ini. Centang <b>Lihat HPP</b> pada akun Anda di menu Manajemen Akses.';
 if(x.err==='sql')return 'Nilai rupiah belum aktif. Jalankan SQL <b>202612310099_nilai_khusus_master.sql</b> di Supabase, lalu Refresh.';
 if(x.err&&!x.data)return 'Nilai rupiah belum bisa diambil dari server. Dicoba lagi otomatis.';
 if(!x.data)return 'Menghitung nilai rupiah…';
 if(!x.data.hpp)return 'Belum ada HPP. Unggah file Item Library di menu <b>Nilai HPP</b>.';
 const kode=new Set(rows.map(y=>y.code)),t=x.data.toko.filter(y=>semua||kode.has(y.code)),jml=k=>t.reduce((q,y)=>q+Number(y[k]),0),tanpa=jml('tanpa'),kosong=jml('kosong');
 return `🔒 Hanya terlihat oleh akun Master. Dihitung dengan HPP terbaru di menu Nilai HPP.${tanpa?` <b>${n(tanpa)} item selisih belum punya HPP</b>, jadi belum ikut dihitung.`:''}${kosong?` ${n(kosong)} SO lama sudah dibersihkan detailnya, jadi nilainya tidak ada.`:''}`;
}
async function showDashboard(){
 const live=viewTicket();
 const d=state.dash,[kpiRpc,analytics,trend,rotation]=await Promise.all(dashReqs());
 const spvs=[...new Set(analytics.flatMap(spvOf).filter(Boolean))].sort((x,y)=>x.localeCompare(y));
 if(d.spv&&!spvs.includes(d.spv))d.spv='';
 const bySpv=r=>!d.spv||spvOf(r).includes(d.spv);
 if(d.store&&!analytics.some(r=>r.code===d.store&&bySpv(r)))d.store='';
 const mst=isAdmin(),nilS=mst&&nilaiD.key===nilaiKunci(nilaiArgs())&&nilaiD.data?.hpp?new Map(nilaiD.data.toko.map(x=>[x.code,x])):null;
 const isiNilai=(r,x)=>({...r,...Object.fromEntries(NILAI_F.map(f=>[f,Number(x?.[f])||0]))}),rpN=(v,t)=>nilS?rp(v,t):'—';
 const rows=analytics.filter(r=>bySpv(r)&&(!d.store||r.code===d.store)).map(r=>isiNilai(r,nilS?.get(r.code)));
 const codes=new Set(rows.map(r=>r.code));
 const cards=state.dashboard.filter(s=>codes.has(s.code));
 // KPI: tanpa filter memakai RPC kpi; dengan filter SPV/toko dijumlahkan dari baris toko terpilih.
 const k=(d.spv||d.store)?sumKpi(rows):isiNilai(kpiRpc,nilS&&sumKpi([...nilS.values()]));
 const a=accuracyOf(k),tot=k.so_total,fin=k.so_finished;
 const kpi=(cls,label,value,sub,p,netral)=>`<div class="kpi ${cls} pakai-ring">${ring(p==null?0:p*100,value,p==null?'kosong':netral?'':ringCls(p))}<div><div class="kpi-l">${label}</div><div class="kpi-s">${sub}</div></div></div>`;
 const vol=(cls,label,value,sub)=>`<div class="vol ${cls}"><div class="vol-l">${label}</div><div class="vol-v">${value}</div><div class="vol-s">${sub}</div></div>`;
 const tabs=[['kpi','KPI & Ringkasan'],['chart','Grafik & Tren'],['acc','Akurasi Area & Toko'],['wf','Workflow'],['risk','Risiko & Progress'],['act','Aktivitas']];
 let body='';
 if(d.tab==='kpi'){
  body=`<div class="sec-title">Ringkasan Operasional <small>${escapeHTML(rangeSummary(d.range))}, akurasi dari SO Approved</small></div>
  <div class="kpis">
   ${kpi('o',L_SKU,PA(a.sku),`<span class="acc-sub">${subSku(k.appr_tally,k.appr_total)}</span>`,a.sku)}
   ${kpi('g',L_QTY,PA(a.qty),`<span class="acc-sub">${apprQty(k)?`<i><strong>${n(k.appr_abs_qty)}</strong> pcs selisih</i><i>dari ${n(k.appr_sys_qty)} pcs</i>`:'<i>Belum ada SO Approved</i>'}</span>`,a.qty)}
   ${mst?kpi('o','Akurasi Nilai',PA(a.val),`<span class="acc-sub">${!nilS?'<i>Berdasarkan HPP</i>':a.val==null?'<i>Belum ada SO Approved</i>':`<i>Selisih <strong>${rp(k.appr_abs_value)}</strong></i><i>dari ${rp(k.appr_sys_value)}</i>`}</span>`,a.val):''}
   ${kpi('a','SO Approved',tot?P(k.so_approved<tot?Math.min(k.so_approved/tot,.999):1):'—',`<span class="acc-sub"><i><b>${n(k.so_approved)}</b> dari ${n(tot)} SO</i><i>${n(k.so_submitted)} menunggu validasi SPV</i></span>`,tot?k.so_approved/tot:null,1)}
  </div>
  <div class="sec-title">Volume & Progress</div>
  <div class="vols">
   ${vol('o','Total SO',n(tot),'SO pada periode & filter')}
   ${vol('g','Completion',P(tot?fin/tot:null),`${n(fin)} SO selesai (SUBMITTED/APPROVED)`)}
   ${vol('o','Item Counted',n(k.sku_done),'Total Item pada SO yang selesai')}
   ${vol('a','Net Variance Qty',signed(k.net_qty_diff),'Actual Qty − System Qty')}
   ${mst?'':vol('a','Overdue',n(k.so_overdue),'SO terjadwal yang sudah lewat tanggal')}
  </div>
  ${mst?`<div class="sec-title">Financial & Risiko</div>
  <div class="vols">
   ${vol('r','Gross Missing',rpN(-k.missing_value),'Nilai kekurangan stok')}
   ${vol('g','Surplus',rpN(k.surplus_value,true),'Nilai kelebihan stok')}
   ${vol('r','Total Value Loss',rpN(k.abs_value),'Total nilai selisih absolut')}
   ${vol('a','Overdue',n(k.so_overdue),'SO terjadwal yang sudah lewat tanggal')}
  </div>
  <p class="small muted hpp-ket">${nilaiKet(rows,!d.spv&&!d.store)}</p>`:''}
  <div class="sec-title">Ringkasan Toko <small>Progress SO berjalan per toko (status terkini)</small></div>
  <div class="store-grid" ${gridStyle(cards.length)}>${cards.length?cards.map(storeCard).sort((a,b)=>b.includes('class="ring')-a.includes('class="ring')).join(''):'<div class="empty">Belum ada toko untuk filter ini.</div>'}</div>
  <div class="sec-title">Perputaran SO per Item & Toko <small>Riwayat hasil fisik SO APPROVED yang masih memiliki detail; tidak menghitung jadwal dan item dilewati.</small></div>
  <div class="tablewrap"><table class="rotation-table fit"><thead><tr><th>Toko</th><th class="num">SO Approved</th><th>SO terakhir</th><th class="num">Hari sejak SO</th><th class="num">Rata-rata jarak SO item</th><th class="num">Pengulangan item</th></tr></thead><tbody>
    ${!rotation?'<tr><td colspan="6" class="empty">Data perputaran belum aktif di server. Admin perlu menjalankan SQL terbaru di Supabase.</td></tr>':rotation.filter(x=>codes.has(x.store_code)).map(x=>`<tr><td><b>${escapeHTML(x.store_name)}</b></td><td class="num">${n(x.approved_so)}</td><td>${x.last_so_date?fmtDate(x.last_so_date):'—'}</td><td class="num">${x.days_since_last===null?'—':n(x.days_since_last)+' hari'}</td><td class="num"><b>${x.avg_item_days===null?'—':n(x.avg_item_days)+' hari'}</b></td><td class="num">${n(x.repeat_events)}</td></tr>`).join('')||'<tr><td colspan="6" class="empty">Belum ada data SO disetujui.</td></tr>'}
  </tbody></table></div>
  <p class="footerhint">Rata-rata perputaran dihitung dari jarak tanggal antar-SO untuk item yang sama. Nilai — berarti belum ada dua penghitungan fisik yang bisa dibandingkan. Data SO lama yang sudah dibersihkan tidak tersedia untuk perhitungan jarak item.</p>`;
 }
 if(d.tab==='chart'){
  body=chartTabHTML(d,rows,trend);
 }
 if(d.tab==='acc'){
  const areaList=areaRows(rows);
  body=`<div class="sec-title">Akurasi per Area <small>${escapeHTML(rangeSummary(d.range))}</small></div>
  <div class="tablewrap"><table class="fit"><thead><tr><th>Area</th><th class="num">Toko</th><th>SPV</th><th class="num">SO</th><th class="num">Approved</th><th class="num">${L_SKU}</th><th class="num">${L_QTY}</th>${mst?'<th class="num">Akurasi Nilai</th>':''}</tr></thead><tbody>
  ${areaList.map(m=>{const x=accuracyOf({appr_total:m.appr_total,appr_tally:m.appr_tally,appr_sys_qty:m.appr_sys_qty,appr_abs_qty:m.appr_abs_qty,appr_sys_value:m.appr_sys_value,appr_abs_value:m.appr_abs_value});return `<tr><td><b>${escapeHTML(m.area)}</b></td><td class="num">${n(m.stores)}</td><td>${escapeHTML([...m.spv].join(', ')||'—')}</td><td class="num">${n(m.so_total)}</td><td class="num">${n(m.so_approved)}</td>${accCell(x.sku,subSkuT(m.appr_tally,m.appr_total))}${accCell(x.qty,subQtyT(apprQty(m)))}${mst?`<td class="num">${PA(x.val)}</td>`:''}</tr>`}).join('')||'<tr><td colspan="8" class="empty">Belum ada data pada periode ini.</td></tr>'}
  </tbody></table></div>
  <div class="sec-title">Akurasi per Toko</div>
  <div class="tablewrap"><table class="fit"><thead><tr><th>Toko</th><th>Area</th><th>SPV</th><th class="num">SO</th><th class="num">Approved</th><th class="num">${L_SKU}</th><th class="num">${L_QTY}</th>${mst?'<th class="num">Akurasi Nilai</th>':''}<th class="num">Net Qty</th>${mst?'<th class="num">Value Loss</th>':''}</tr></thead><tbody>${analyticsRows(rows)||'<tr><td colspan="10" class="empty">Belum ada data pada periode ini.</td></tr>'}</tbody></table></div>
  <p class="footerhint">Akurasi hanya dihitung dari SO berstatus APPROVED pada periode yang dipilih. SO yang sudah dibersihkan tetap dihitung dari ringkasannya.</p>${mst?`<p class="footerhint">${nilaiKet(rows)}</p>`:''}`;
 }
 if(d.tab==='wf'){
  const wfT=k.so_scheduled+k.so_running+k.so_submitted+k.so_approved,step=(label,val,tone)=>`<div class="wf ${tone}"><small>${label}</small><b>${n(val)}</b>${rel([[wfT?100*val/wfT:0,'w-'+tone]])}<span>${wfT?Math.round(100*val/wfT):0}% dari semua SO</span></div>`;
  body=`<div class="wf-row">${step('Terjadwal',k.so_scheduled,'blue')}<i>→</i>${step('Sedang Counting',k.so_running,'orange')}<i>→</i>${step('Validasi SPV',k.so_submitted,'amber')}<i>→</i>${step('Approved',k.so_approved,'green')}</div>
  <p class="footerhint">Alur: Jadwal (SCHEDULED) → Counting Store (COUNTING/RECOUNT) → Validasi SPV (SUBMITTED) → Approved.</p>`;
 }
 if(d.tab==='risk'){
  const list=cards.slice().sort((x,y)=>(x.total?x.done/x.total:0)-(y.total?y.done/y.total:0));
  body=`<div class="store-grid" ${gridStyle(list.length)}>${list.map(storeCard).join('')||'<div class="empty">Belum ada data.</div>'}</div><p class="footerhint">Diurutkan dari progress terendah.</p>`;
 }
 if(d.tab==='act'){
  body=isAdmin()?'<div class="card" id="auditCard"></div>':'<div class="empty">Log aktivitas hanya tersedia untuk Admin.</div>';
 }
 live();$('#content').innerHTML=`<div class="card filter-card">
  <div class="filters">
   <select class="input select" data-change="dash-spv" id="dSpv"><option value="">Semua SPV</option>${spvs.map(sp=>`<option value="${escapeHTML(sp)}" ${d.spv===sp?'selected':''}>${escapeHTML(sp)}</option>`).join('')}</select>
   <select class="input select" data-change="dash-filter" id="dStore"><option value="">Semua Store</option>${analytics.filter(bySpv).map(r=>`<option value="${escapeHTML(r.code)}" ${d.store===r.code?'selected':''}>${escapeHTML(r.name)}</option>`).join('')}</select>
   <select class="input select" data-change="dash-filter" id="dType"><option value="">Semua Jenis SO</option><option value="GRAND" ${d.type==='GRAND'?'selected':''}>Grand SO</option><option value="PARTIAL" ${d.type==='PARTIAL'?'selected':''}>Partial SO</option></select>
   ${rangeControlHTML('dash',d.range)}

  </div>
 </div>
 <div class="card tabs-card"><span class="tabs-lbl">ANALISA</span>${tabs.map(([id,l])=>`<button class="tab ${d.tab===id?'on':''}" data-act="dash-tab" data-tab="${id}">${l}</button>`).join('')}</div>
 ${body}`;
 if(d.tab==='act'&&isAdmin())loadAudit().catch(()=>{});
 if(mst&&['kpi','chart','acc'].includes(d.tab))nilaiMuat();
}
CHG['dash-spv']=async()=>{state.dash.spv=$('#dSpv').value;state.dash.store='';await showDashboard()};
CHG['dash-filter']=async()=>{state.dash.store=$('#dStore').value;state.dash.type=$('#dType').value;await showDashboard()};
ACT['dash-tab']=async el=>{state.dash.tab=el.dataset.tab;await showDashboard()};
function resetPage(p){
 if(p==='dash'){state.dash.spv='';state.dash.store='';state.dash.type='';state.dash.bucket='week';state.dash.range=newRange()}
 else if(p==='sch'){state.sch.store='';state.sch.range=newRange()}
 else if(p==='exp'){state.exp.store='';state.exp.range={...newRange(),kind:'d30'};state.exp.sel=new Set()}
 else if(p==='count'){Object.assign(state.count,{offset:0,search:'',filter:'ALL',team:'',listQ:''})}
 else if(p==='validation'){Object.assign(state.validation,{offset:0,search:'',filter:'VARIANCE',status:'ALL',listQ:''})}
 else if(p==='cov'){Object.assign(state.cov,{filter:'ALL',search:'',offset:0,sel:new Set(),selectMode:'MANUAL'})}
 else if(p==='ba'&&state.ba){state.ba.status='ALL';state.ba.store='ALL'}
}
const rstHTML=p=>`<button class="btn ghost sm filter-reset" data-act="filters-reset" data-p="${p}" title="Kembalikan filter di blok ini ke awal">↺ Reset</button>`;
ACT['filters-reset']=async el=>{resetPage(el.dataset.p);await render()};

/* ---------- Import CSV inventory ---------- */
function parseCSV(text){
 text=text.replace(/^﻿/,'');
 const head=text.split(/\r?\n/)[0]||'';
 const delim=[',',';','\t'].map(d=>[d,head.split(d).length-1]).sort((a,b)=>b[1]-a[1])[0][0];
 if(!head.includes(delim))throw Error('CSV harus memiliki beberapa kolom terpisah koma / titik koma / tab.');
 let rows=[],cells=[],part='',quoted=false;
 for(let i=0;i<text.length;i++){const ch=text[i];
  if(ch==='"'){if(quoted&&text[i+1]==='"'){part+='"';i++}else quoted=!quoted}
  else if(ch===delim&&!quoted){cells.push(part);part=''}
  else if((ch==='\n'||ch==='\r')&&!quoted){if(ch==='\r'&&text[i+1]==='\n')i++;cells.push(part);if(cells.some(x=>x.trim()))rows.push(cells);cells=[];part=''}
  else part+=ch;}
 if(quoted)throw Error('Format CSV tidak valid: tanda kutip tidak tertutup.');
 if(part!==''||cells.length){cells.push(part);if(cells.some(x=>x.trim()))rows.push(cells)}
 if(!rows.length)throw Error('CSV kosong.');
 return rows;
}
function normHead(s){return String(s||'').trim().toLowerCase().replace(/[\s_-]+/g,'')}
function importRows(csv){
 const parsed=parseCSV(csv);const headers=parsed.shift().map(normHead);
 const index=names=>names.map(normHead).map(v=>headers.indexOf(v)).find(i=>i>=0)??-1;
 const cName=index(['NAME_VARIANT','Name - Variant','Name Variant','Item Name','Nama Item']);const cEnd=index(['ENDING','Ending Inventory','Qty','Stok Akhir']);const cCat=index(['CATEGORY','Category Name','Category']);const cRetail=index(['Harga Retail','Retail Price','Harga_Retail','RETAIL']);const cCost=index(['COST','HPP','Unit Cost','Unit_Cost']);
 if(cName<0||cEnd<0)throw Error('File harus memuat Name - Variant (atau Item Name) dan Ending. Kolom SKU tidak diperlukan.');
 const body=parsed.map((cells,i)=>({cells,line:i+2})).filter(row=>!String(row.cells[cEnd]||'').trim().startsWith('-'));
 if(body.length>10000)throw Error('Maksimal 10.000 item per upload.');
 const out=[],byName=new Map(),merged=[],conflicts=[];
 for(const {cells:v,line} of body){
  const name=String(v[cName]||'').replace(/\s+/g,' ').trim();
  const ending=String(v[cEnd]||'').trim();
  const cost=cCost>=0?String(v[cCost]||'0').trim():'0';
  const retail=cRetail>=0?(String(v[cRetail]||'').trim()||'0'):'0';
  const category=cCat>=0?String(v[cCat]||'').replace(/\s+/g,' ').trim():'';
  if(!name||!/^[0-9]+$/.test(ending)||!/^[0-9]+(\.[0-9]{1,2})?$/.test(cost)||!/^[0-9]+(\.[0-9]{1,2})?$/.test(retail))throw Error(`Baris ${line} tidak valid: Nama Item/Ending/Cost.`);
  const row={name,category,ending:Number(ending),cost:Number(cost),retail:Number(retail)};
  const key=name.toUpperCase();
  const existing=byName.get(key);
  if(!existing){byName.set(key,{row,line});out.push(row);continue}
  const prev=existing.row;
  const sameMetadata=prev.category.toUpperCase()===row.category.toUpperCase()&&prev.cost===row.cost&&prev.retail===row.retail;
  // Duplikat dengan 0 unit aman dibuang jika category/harga sama.
  // Jika dua baris berisi stok positif, jangan menjumlahkan atau mengambil salah satu secara diam-diam.
  if(sameMetadata&&(prev.ending===0||row.ending===0)){
   let keptLine=existing.line,removedLine=line;
   if(prev.ending===0&&row.ending>0){prev.ending=row.ending;prev.name=row.name;keptLine=line;removedLine=existing.line;existing.line=line}
   merged.push({name:key,keptLine,removedLine,reason:'Duplikat stok 0, metadata identik'});
  }else{
   conflicts.push({name:key,firstLine:existing.line,nextLine:line,firstQty:prev.ending,nextQty:row.ending,
    firstCategory:prev.category,nextCategory:row.category,firstCost:prev.cost,nextCost:row.cost,firstRetail:prev.retail,nextRetail:row.retail,
    reason:!sameMetadata?'Kategori/HPP/Harga berbeda':'Kedua baris memiliki stok positif'});
  }
 }
 if(conflicts.length){
  const err=new Error(`Ditemukan ${conflicts.length} duplikat Nama Item berkonflik. Contoh: ${conflicts[0].name} (baris ${conflicts[0].firstLine} & ${conflicts[0].nextLine}). Unduh laporan konflik dan perbaiki file CSV. Stok tidak diubah.`);
  err.conflicts=conflicts;throw err;
 }
 out.skipped=parsed.length-body.length;out.skippedNames=parsed.filter(v=>String(v[cEnd]||'').trim().startsWith('-')).map(v=>String(v[cName]||'').replace(/\s+/g,' ').trim());out.deduplicated=merged.length;out.dedupeDetails=merged;
 return out;
}

/* ---------- SO Schedule ---------- */
function assignNo(rows){
 const cnt={};
 rows.forEach(r=>{const x=nomorSO.get(nomorKey(r));if(x)r.no=x});
 rows.slice().sort((a,b)=>(a.planned_date||'').localeCompare(b.planned_date||'')||(a.started_at||'').localeCompare(b.started_at||'')).forEach(r=>{
  const d=r.planned_date||(r.started_at||'').slice(0,10)||iso(new Date());
  const k=r.store_code+r.so_type+d;cnt[k]=(cnt[k]||0)+1;if(nomorSO.has(nomorKey(r)))return;
  const [y,m,dd]=d.split('-');
  r.no=`SO-${r.so_type==='PARTIAL'?'P':'G'}-${r.store_code}-${dd}${m}${y.slice(2)}-${String(cnt[k]).padStart(3,'0')}`;
 });
 return rows;
}
function schActions(r){
 const a=[],mgr=canManage();
 if(r.status==='SCHEDULED'){
  a.push(btn('▶ Proses','sch-start','primary',{store:r.store_code,id:r.id}));
  a.push(btn('✎ Edit','sch-edit','outline',{id:r.id}));
  if((r.so_type==='PARTIAL'||!grandAllItems(r))&&nb63State!==false)a.push(btn('＋ Barang baru','nb-open','outline',{id:r.id}));
  a.push(btn('Hapus','sch-del','danger',{id:r.id}));
 }else if(r.status==='COUNTING'||r.status==='RECOUNT'){
  a.push(btn('Lanjut Counting','count-open','primary',{store:r.store_code,cycle:r.id}));
  if(r.status==='COUNTING'&&nb63State!==false)a.push(btn('＋ Barang baru','nb-open','outline',{id:r.id}));
  if(mgr)a.push(btn('Hapus','sch-del','danger',{id:r.id}));
 }else{
  // v50: Store dan SO yang detailnya sudah diarsip membuka Ringkasan SO (bukan Validasi)
  if(state.me.role==='store'||r.archived)a.push(btn('View Detail','so-sum','outline',{id:r.id,from:'schedule'}));
  else a.push(btn('View Detail','val-open','outline',{id:r.id,store:r.store_code}));
  if(isAdmin()&&r.status==='SUBMITTED')a.push(btn('Hapus','sch-del','danger',{id:r.id}));
 }
 return a.join('');
}
async function showSchedule(){
 const live=viewTicket();
 const sc=state.sch;
 const [listRaw,sum]=await Promise.all([listSO({store:sc.store,open:true}),badgeCounts(sc.store).catch(()=>null)]);
 const rows=assignNo(listRaw);
 sc.rows=rows;
 const gIds=rows.filter(r=>r.so_type==='GRAND'&&r.status!=='APPROVED').map(r=>r.id);
 const ptIds=rows.filter(r=>['SCHEDULED','COUNTING','RECOUNT'].includes(r.status)).map(r=>r.id);
 const [meta,ptMap]=(await Promise.all([gIds.length?g53Rpc('cycle_meta',{p_cycles:gIds}).catch(()=>null):null,ptIds.length?ptRpc('pos_team_list',{p_cycles:ptIds}).catch(()=>null):null])).map(x=>x||{});
 const created=sc.justCreated;
 if(created && rows.some(r=>r.id===created.id)){sc.folders=sc.folders||{};sc.folders[created.store]=true}
 // v52: SO yang sudah selesai (APPROVED) tidak ditampilkan di Create Schedule agar daftar tetap pendek.
 // Riwayatnya tetap ada di Export, Ringkasan SO, dan Berita Acara.
 const show=rows.filter(r=>r.status!=='APPROVED');
 // v84: Grand dan Partial dipisah seperti di Counting. Pertama dibuka: jenis yang ada jadwalnya, Grand didahulukan.
 if(!typeTabs().sch)typeTabs().sch=show.length&&!show.some(r=>soTypeOf(r)==='GRAND')?'PARTIAL':'GRAND';
 const tab=typeTabs().sch,tabNm=tab==='GRAND'?'Grand SO':'Partial SO',shown=byTypeTab('sch',show);
 const open=show.length,doneAll=Number(sum?.so_approved??rows.length-show.length)||0;
 const groups=new Map();
 for(const r of shown.slice().sort((a,b)=>(a.planned_date||'').localeCompare(b.planned_date||''))){
  if(!groups.has(r.store_code))groups.set(r.store_code,{name:r.store_name,rows:[]});
  groups.get(r.store_code).rows.push(r);
 }
 live();$('#content').innerHTML=`${created && rows.some(r=>r.id===created.id)?`<div class="note success schedule-created" role="status">Jadwal berhasil disimpan untuk <b>${escapeHTML(labelStore(created.store))}</b> pada ${fmtDate(created.date)}. Nomor SO: <b>${escapeHTML(rows.find(r=>r.id===created.id)?.no||created.id)}</b>. Folder toko dibuka otomatis.</div>`:created?`<div class="note warning schedule-created" role="status">Pembuatan jadwal telah dikonfirmasi server, tetapi tidak ditemukan dalam daftar dengan filter saat ini. Periksa toko dan Refresh; referensi ${escapeHTML(created.id)}.</div>`:''}<div class="toolbar-top">
  <div class="pills"><span class="pill-stat">Belum Selesai · ${n(open)}</span>${doneAll?`<span class="pill-stat ok" title="SO APPROVED tidak ditampilkan di sini. Lihat di menu Export / Ringkasan SO.">Selesai (disembunyikan) · ${n(doneAll)}</span>`:''}</div>
  <div class="toolbar-right"><select class="input select" data-change="sch-filter">${storeOptions(sc.store,true)}</select>
   ${btn('+ Partial SO','b-open',tab==='PARTIAL'?'primary':'outline',{type:'PARTIAL'})}${btn('+ Grand SO','b-open',tab==='GRAND'?'primary':'outline',{type:'GRAND'})}</div></div>
 ${typeTabsHTML('sch',show)}
 <div class="note info">${isAdmin()||state.me.role==='spv'?'Jadwal per toko. Hanya SO yang belum selesai yang tampil. SO yang sudah APPROVED dipindah ke Export, Ringkasan SO, dan Berita Acara.':'Jadwal SO toko Anda. Saat klik Proses, sistem memeriksa ulang item yang masih tersedia dan boleh dihitung; perubahan akan ditampilkan sebelum dimulai.'}</div>
 ${groups.size?[...groups.values()].map(g=>{const run=g.rows.filter(r=>['COUNTING','RECOUNT'].includes(r.status)).length;const busy=g.rows.some(r=>['COUNTING','RECOUNT','SUBMITTED'].includes(r.status));const code=g.rows[0].store_code;const isOpen=(state.sch.folders||{})[code]??busy;return `<details class="card store-folder" data-code="${escapeHTML(code)}" ${isOpen?'open':''}>
   <summary><span class="sf-name">${escapeHTML(g.name)}</span><span class="sf-meta">${n(g.rows.length)} SO${run?` · ${n(run)} sedang berjalan`:''}</span></summary>
   ${tab==='GRAND'&&grandBuka(rows,code).length>1?`<div class="pos-info"><span><b>${n(grandBuka(rows,code).length)} jadwal menghitung toko ini.</b> SKU yang sama di beberapa jadwal dijumlahkan.</span><span class="row">${btn('Item belum masuk jadwal','luar-baru','ghost sm',{store:code})}${btn('Lihat cakupan gabungan','cov-gabungan','ghost sm',{store:code})}</span></div>`:''}
   <div class="tablewrap"><table><thead><tr><th>SO</th><th>Tanggal</th><th>PIC</th><th>Status</th><th class="num" title="Jumlah pada jadwal. Diperiksa ulang saat Proses.">Item jadwal</th><th>Action</th></tr></thead><tbody>${g.rows.map(r=>`<tr data-cycle="${escapeHTML(r.id)}" class="${created?.id===r.id?'schedule-new-row':''}"><td><b class="mono">${escapeHTML(r.no)}</b><br><small class="muted">${r.so_type==='PARTIAL'?'PARTIAL':'GRAND'}${r.start_time?' • '+escapeHTML(r.start_time.slice(0,5)):''}${grandAllItems(r)?' • semua item':r.team_map?' • per tim/POS':(r.scope_rule?' • category/warna':'')}</small>${ptLocked(ptMap[r.id]||[])?`<br><small class="pt-line">🔒 ${escapeHTML(ptText(ptMap[r.id]))}</small>`:''}</td><td>${fmtDate(r.planned_date)}</td><td>${escapeHTML(r.pic||'-')}${meta[r.id]?.approver_name?`<br><small class="muted" title="Approver Manager BA Grand SO">✔ ${escapeHTML(meta[r.id].approver_name)}</small>`:''}</td><td>${tahap(r.status)+chip(r.status)}</td><td class="num">${scopeCountCell(r)}</td><td class="actions">${schActions(r)}</td></tr>`).join('')}</tbody></table></div>
  </details>`}).join(''):`<div class="card empty">Belum ada ${tabNm} pada filter ini.${state.me.role==='store'?'':` Klik + ${tabNm} untuk membuat jadwal.`}</div>`}`;
}
document.addEventListener('toggle',e=>{const d=e.target;if(d&&d.classList&&d.classList.contains('store-folder')&&d.dataset.code){state.sch.folders=state.sch.folders||{};state.sch.folders[d.dataset.code]=d.open}},true);
document.addEventListener('toggle',e=>{const d=e.target;if(d&&d.classList&&d.classList.contains('month-folder')&&d.dataset.mkey){state.exp.months=state.exp.months||{};state.exp.months[d.dataset.mkey]=d.open}},true);
document.addEventListener('toggle',e=>{const d=e.target;if(d&&d.classList&&d.classList.contains('month-folder')&&d.dataset.mfkey){state.mf=state.mf||{};state.mf[d.dataset.mfkey]=d.open}},true);
CHG['sch-filter']=async el=>{state.sch.store=el.value;await showSchedule()};
// v46: jadwal adalah snapshot. Jika sebagian item berubah eligible/inventory,
// minta persetujuan pengguna untuk menyaring item tak valid, lalu START atomik.
// Tidak membuka item terkunci, membuat jadwal baru, atau menghapus histori.
async function startScheduledSafely(cycleId,storeCode){
 let d;
 const row=(state.sch.rows||[]).find(r=>r.id===cycleId)||(state.count.cycles||[]).find(r=>r.id===cycleId)||(state.count.rows||[]).find(r=>r.id===cycleId);
 if(row?.so_type==='GRAND'){ // v87
  const kode=row.store_code||storeCode,semua=grandBuka(await listSO({store:kode,open:true}).catch(()=>[]),kode),inv=grandInv(kode),total=grandJumlah(semua);
  const s88=semua.length>1?await s88Rpc('grand_satu_so',{p_cycle:cycleId}).catch(()=>null):null;
  if(!s88&&semua.length>1&&inv&&total>inv&&!confirm(`PERIKSA DULU\n\n${grandLebihTeks(semua.length,total,inv)}\n\nTetap mulai SO ini?`))return {started:false,needsEdit:false};
 }
 // v66: Grand SO tidak memakai pemeriksaan putaran sama sekali.
 if(row?.so_type==='GRAND'&&await g59Ready(row.store_code||storeCode)){
  if(storeCode&&row.store_code&&row.store_code!==storeCode)throw Error('Toko jadwal tidak cocok dengan toko yang sedang dibuka. Refresh daftar.');
  if(!confirm(`Mulai Grand SO?\n\n${grandAllItems(row)?'Semua item inventory':'Semua item yang cocok dengan cakupan jadwal'} dimasukkan, termasuk yang baru saja dihitung.\n\nStok sistem diambil dari inventory saat ini.`))return {started:false,needsEdit:false};
  const out=await rpc('grand_start',{p_cycle:cycleId});
  if(!out?.cycle_id)throw Error('Server belum mengonfirmasi SO dimulai. Periksa status jadwal sebelum mengulangi.');
  {const w=grandAllItems(row)?0:Number(row.scope_count)||0,m=Number(out.started_count)||0;toast(`Grand SO dimulai: ${n(m)} item siap dihitung.${w&&m&&w!==m?` Di jadwal tercatat ${n(w)}; bedanya karena inventory diunggah ulang setelah jadwal dibuat.`:''}`)}
  return {started:true,out};
 }
 try{d=await rpc('schedule_check',{p_cycle:cycleId})}
 catch(err){
  if(/schedule_check|schema cache|could not find the function/i.test(err.message||''))
   throw Error('SQL migrasi 044 belum tersedia di Supabase. Jalankan SQL 044 sebelum memproses jadwal.');
  throw err;
 }
 if(storeCode&&d?.store_code!==storeCode)throw Error('Toko jadwal tidak cocok dengan toko yang sedang dibuka. Refresh daftar.');
 const total=Number(d?.requested_count)||0,ready=Number(d?.ready_count)||0;
 const removed=Number(d?.removed_count)||0;
 const detail=[];
 if(Number(d?.locked_count))detail.push(`${n(d.locked_count)} terkunci / putaran berubah`);
 if(Number(d?.missing_count))detail.push(`${n(d.missing_count)} tidak ada di inventory`);
 if(Number(d?.active_count))detail.push(`${n(d.active_count)} masih dalam SO lain`);
 if(Number(d?.scope_changed_count))detail.push(`${n(d.scope_changed_count)} tidak sesuai kategori/tim`);
 if(!ready){
  alert(`Jadwal belum dapat dimulai. Dari ${n(total)} item, tidak ada yang masih bisa di-SO.${detail.length?'\nPenyebab: '+detail.join(', ')+'.':''}\n\nJadwal tidak dihapus dan rasio tidak diubah. Silakan Edit untuk memilih ulang item yang memenuhi syarat.`);
  return {started:false,needsEdit:true};
 }
 // v51: Grand SO otomatis memasukkan semua item; item terkunci putaran tidak lagi dikeluarkan.
 const g=grandAllItems(row)?await g51Rpc('grand_preview',{p_store:d?.store_code||storeCode,p_date:row.planned_date||null,p_cycle:cycleId}).catch(()=>null):null;
 const message=g
  ?`Mulai Grand SO?\n\nSemua item: ${n(g.total)}\nSemua item diisi toko (qty empat posisi), tidak dikaitkan dengan Partial SO.\n\nStok sistem diambil dari inventory saat ini.`
  :row?.so_type==='GRAND'
  ?`Mulai Grand SO?\n\nSemua item yang cocok dengan cakupan jadwal dimasukkan (tidak dibatasi putaran atau Partial SO).\n\nStok sistem diambil dari inventory saat ini.`
  :removed
  ?`Jadwal semula: ${n(total)} item.\nBisa diproses sekarang: ${n(ready)} item.\nTidak dapat dimasukkan: ${n(removed)} item (${detail.join(', ')}).\n\nLanjutkan dengan ${n(ready)} item yang valid? Item lain dikeluarkan dari jadwal ini dan perubahan dicatat di Audit. SO lama tidak diubah.`
  :`Mulai SO dengan ${n(ready)} item? Stok sistem diambil dari inventory saat ini.`;
 if(!confirm(message))return {started:false,needsEdit:false};
 const out=await rpc('start_cycle_checked',{p_cycle:cycleId,p_signature:d.signature});
 if(!out?.cycle_id)throw Error('Server belum mengonfirmasi SO dimulai. Periksa status jadwal sebelum mengulangi.');
 toast(g||row?.so_type==='GRAND'?'Grand SO dimulai. Semua item siap dihitung.':removed?`SO dimulai: ${n(out.started_count)} item. ${n(out.excluded_count)} item tak valid tidak dimasukkan.`:'SO dimulai. Lanjutkan Counting.');
 return {started:true,out};
}
ACT['sch-start']=async el=>{
 const result=await startScheduledSafely(el.dataset.id,el.dataset.store);
 if(!result.started){if(result.needsEdit){const r=state.sch.rows.find(x=>x.id===el.dataset.id);if(r)openBuilder(null,r)}return}
 state.store=el.dataset.store;state.count.cycle=el.dataset.id;state.count.open=true;state.count.offset=0;state.count.search='';state.count.filter='ALL';state.count.team='';state.page='count';await refreshDashboard();await render();
};
ACT['sch-edit']=async el=>{const r=state.sch.rows.find(x=>x.id===el.dataset.id);if(!r)throw Error('Jadwal tidak ditemukan. Muat ulang halaman.');openBuilder(null,r)};
ACT['sch-del']=async el=>{
 if(!confirm('Hapus SO/jadwal ini? Draft counting yang belum disubmit ikut terhapus.'))return;
 await rpc('schedule_delete',{p_cycles:[el.dataset.id]});toast('Jadwal dihapus');
 state.count.sel.delete(el.dataset.id);await render();
};
ACT['b-open']=async el=>openBuilder(el.dataset.type,null,el.dataset.store?{store:el.dataset.store,dari:state.page,luar:el.dataset.luar==='1'&&s104State!==false}:{});

/* ---------- v51: Grand SO otomatis semua item + selesai otomatis dari Partial ---------- */
let g51Available=true;
const g51Missing=ex=>ex&&(ex.code==='PGRST202'||/could not find the function|schema cache|does not exist/i.test(ex.message||''));
async function g51Rpc(name,args){
 if(!g51Available)return null;
 try{return await rpc(name,args)}
 catch(ex){if(g51Missing(ex)){g51Available=false;state.online=true;return null}throw ex}
}
// v59: Grand SO bebas kunci putaran. true bila SQL 059 terpasang; bila belum, form memakai aturan lama.
let g59State=null;
async function g59Ready(store){
 if(g59State!==null)return g59State;
 try{await rpc('grand_scope_preview',{p_store:store,p_rule:{},p_teams:[]});g59State=true}
 catch(ex){if(!g51Missing(ex))throw ex;g59State=false;state.online=true}
 return g59State;
}
const grandFree=b=>b?.type==='GRAND'&&g59State===true;
// Jumlah item pada satu warna yang boleh dipilih: Grand = semua, Partial = hanya putaran terendah
const pickable=(b,x)=>Number((luarOn(b)?x.luar:grandFree(b)?x.sku_count:x.eligible_count)??0);
async function scopeCheck(b,store,rule,teams){
 if(grandFree(b))return rpc('grand_scope_preview',{p_store:store,p_rule:teams?null:rule,p_teams:teams||[]});
 return teams?rpc('teams_preview',{p_store:store,p_teams:teams}):rpc('scope_preview',{p_store:store,p_type:b.type,p_rule:rule});
}
// Sama dengan tsi_so_g51_is_all di SQL: Grand tanpa category/item/tim = semua item
function grandAllItems(r){
 if(!r||r.so_type!=='GRAND')return false;
 const rule=r.scope_rule,teams=r.team_map;
 const emptyArr=v=>!Array.isArray(v)||!v.length;
 return (!rule||typeof rule!=='object'||(emptyArr(rule.categories)&&emptyArr(rule.skus)))&&emptyArr(teams);
}
const invCount=code=>state.dashboard.find(x=>x.code===code)?.inventory_count;
/* v87: beberapa Grand SO di satu toko seharusnya saling melengkapi. Bila jumlah SKU-nya melebihi inventory toko,
   pasti ada SKU yang masuk ke lebih dari satu SO, jadi diingatkan sebelum toko mulai menghitung. */
const grandBuka=(rows,store)=>rows.filter(r=>r.store_code===store&&r.so_type==='GRAND'&&OPEN_ST.includes(r.status));
const grandJumlah=rows=>rows.reduce((a,r)=>a+(Number(r.scope_count)||0),0);
const grandInv=store=>Number((state.dashboard||[]).find(x=>x.code===store)?.inventory_count)||0;
const grandLebihTeks=(k,total,inv)=>`${n(k)} Grand SO di toko ini berisi total ${n(total)} SKU, padahal inventory toko ${n(inv)} SKU. SKU yang sama masuk ke beberapa SO${s88State===false?', jadi akan dihitung berulang.':'. Tim cukup mengisi area masing-masing; hitungannya dijumlahkan menjadi satu SKU.'}`;
/* v88: semua jadwal Grand SO satu toko dalam satu putaran adalah satu SO.
   v91: SKU yang sama boleh ada di beberapa jadwal (pos). Hitungannya dijumlahkan, dan di cakupan dihitung satu SKU. */
let s88State=null; // false = SQL 088 belum dijalankan
async function s88Rpc(name,args){
 if(s88State===false)return null;
 try{const d=await rpc(name,args);s88State=true;return d}
 catch(ex){if(!rpcMissing(ex,name))throw ex;s88State=false;state.online=true;return null}
}
let s88Nama={store:'',at:0,m:new Map()};
async function s88No(store){
 if(s88Nama.store!==store||Date.now()-s88Nama.at>60000){const l=assignNo(await listSO({store,open:true}).catch(()=>[]));s88Nama={store,at:Date.now(),m:new Map(l.map(r=>[r.id,r.no]))}}
 const m=s88Nama.m;return x=>m.get(x.id)||`Grand SO ${fmtDate(x.planned_date)}`;
}
const SATU={ALL:'Semua SKU',BELUM:'Belum diisi',SUDAH:'Sudah diisi',DOBEL:'Dihitung di lebih dari satu SO',SISA:'Kekurangan belum masuk BA',LUAR:'Di luar semua Grand SO'};
let satu={store:'',f:'ALL',q:'',o:0,at:0,d:null,buka:false,seq:0};
function satuHTML(){
 const d=satu.d;if(!(d?.so?.length>1)||satu.store!==state.cov.store)return '';
 const no=satu.no,p=gcovPct(d.sudah,d.sku),so=d.so.slice().sort((a,b)=>no(a).localeCompare(no(b)));
 const st={BELUM:chip('BELUM','Belum diisi'),TALLY:chip('TALLY'),SELISIH:chip('SELISIH'),TUNGGU:chip('COUNTING','Menunggu SO lain'),ARSIP:'<span class="chip gray">Selesai, rincian di Drive</span>',LUAR:'<span class="chip gray">Di luar semua Grand SO</span>'};
 const num=(l,v,sub,cls='')=>`<div class="gcov-num ${cls}"><small>${l}</small><b>${v}</b><span>${sub}</span></div>`;
 const lihat=(f,t='Lihat')=>`<button class="link-btn" data-act="satu-filter" data-v="${f}">${t}</button>`;
 return `<div class="card satu"><div class="card-head"><div><h3>Grand SO toko ini: satu kesatuan</h3><small class="muted">Gabungan ${n(so.length)} SO Schedule. Setiap SKU dihitung satu kali, walaupun ada di beberapa jadwal.</small></div>${canManage()?btn('Hitung ulang gabungan','satu-ulang','ghost sm'):''}</div>
  <div class="gcov-nums">${num('SKU di inventory toko',n(d.inventory),`${n(d.luar)} belum masuk Grand SO ${Number(d.luar)?lihat('LUAR'):''}`)}${num('SKU masuk Grand SO',n(d.sku),`dari ${n(so.length)} SO`)}${num('Sudah diisi',n(d.sudah),`${p}% dari SKU Grand SO`,'g')}${num('Belum diisi',n(d.belum),Number(d.belum)?lihat('BELUM'):'semua sudah diisi','a')}${num('Selisih',n(d.selisih),Number(d.tunggu)?`${n(d.tunggu)} SKU menunggu SO lain`:'hitungan gabungan dibanding sistem','o')}</div>
  ${Number(d.ganda)?`<div class="note info small">${n(d.ganda)} SKU ada di lebih dari satu jadwal. Tiap tim mengisi area masing-masing dan hitungannya dijumlahkan.${Number(d.dobel)?` ${n(d.dobel)} SKU sudah diisi di lebih dari satu SO. ${lihat('DOBEL','Periksa')}`:''}</div>`:''}
  ${so.every(x=>x.status==='SCHEDULED')?'<p class="small muted">Semua jadwal belum dimulai, jadi seluruh SKU masih tercatat belum diisi. Angkanya bertambah setelah tim mulai menghitung.</p>':''}
  ${Number(d.arsip)?`<div class="note info small">${n(d.arsip)} SKU sudah selesai dan rinciannya sudah dipindah ke Google Drive. Selisihnya ada di BA masing-masing dan tidak ikut di kotak Selisih.</div>`:''}
  ${Number(d.sisa)?`<div class="note warning small"><b>${n(d.sisa)} SKU punya kekurangan yang belum tercatat di BA mana pun</b>, karena jadwal yang menunggunya sudah dihapus. ${lihat('SISA')} Lakukan Revalidasi pada BA Grand SO terkait supaya kekurangannya tercatat.</div>`:''}
  <details class="satu-so"><summary>Progres tiap SO Schedule</summary>${so.map(x=>`<div class="nb-item"><div><b class="mono">${escapeHTML(no(x))}</b><small>${CYC_LAB[x.status]||(x.status==='APPROVED'?'Approved':escapeHTML(x.status))}</small></div><div>${n(x.sudah)} dari ${n(x.total)} SKU diisi</div></div>`).join('')}</details>
  <details class="satu-isi" ${satu.buka?'open':''}><summary>Daftar SKU gabungan</summary>
   <div class="toolbar"><input id="satuQ" class="input grow" placeholder="Cari nama item" value="${escapeHTML(satu.q)}"/>${btn('Cari','satu-cari','outline')}<select class="input select" data-change="satu-filter" aria-label="Filter SKU gabungan">${Object.entries(SATU).map(([k,l])=>`<option value="${k}" ${k===satu.f?'selected':''}>${l}</option>`).join('')}</select></div>
   <div class="tablewrap"><table class="satu-table"><thead><tr><th>Item &amp; Warna</th><th>Status</th><th>Hitungan per SO</th><th class="num">Total gabungan</th></tr></thead><tbody>${d.items.map(x=>`<tr><td class="nm">${nameBadge(x.name,x.category)}</td><td>${st[x.st]||''}</td><td class="small">${(x.so||[]).filter(o=>o.isi).map(o=>`<span class="mono">${escapeHTML(no(o))}</span>: <b>${o.total==null?'selesai':n(o.total)}</b>`).join('<br>')||((x.so||[]).length?`<span class="muted">belum diisi (${n(x.so.length)} SO)</span>`:'<span class="muted">—</span>')}</td><td class="num"><b>${x.total==null?'—':n(x.total)}</b></td></tr>`).join('')||`<tr><td colspan="4" class="empty">Tidak ada SKU pada pilihan ini.</td></tr>`}</tbody></table></div>
   <div class="pager"><span class="small muted">${n(d.total_filtered?satu.o+1:0)}–${n(Math.min(satu.o+50,d.total_filtered))} dari ${n(d.total_filtered)} SKU</span><div class="row">${btn('← Sebelumnya','satu-prev','outline')}${btn('Berikutnya →','satu-next','outline')}</div></div>
  </details></div>`;
}
// Panel gabungan dimuat terpisah supaya tidak menahan layar, paling sering sekali per menit.
async function paintSatu(paksa){
 const store=state.cov.store;
 if(satu.store!==store)satu={store,f:'ALL',q:'',o:0,at:0,d:null,buka:false,seq:satu.seq};
 if(!paksa&&satu.d&&Date.now()-satu.at<60000)return;
 const seq=++satu.seq;satu.at=Date.now();
 const [d,no]=await Promise.all([s88Rpc('grand_satu',{p_store:store,p_filter:satu.f,p_search:satu.q,p_offset:satu.o,p_limit:50}),s88No(store)]);
 if(seq!==satu.seq||satu.store!==store)return;
 if(d){satu.d=d;satu.no=no} // halaman yang selesai dimuat belakangan memakai data ini
 const el=$('#grandSatu');if(!el||state.cov.store!==store)return;
 if(!d){el.innerHTML=canManage()?'<div class="note warning small">Penjumlahan SKU antar jadwal Grand SO belum aktif. Admin perlu menjalankan SQL <b>202612310088_grand_satu_kesatuan.sql</b> di Supabase.</div>':'';return}
 if(!paksa&&el.contains(document.activeElement)&&document.activeElement.matches('input,select'))return;
 el.innerHTML=satuHTML();
}
const satuSlot=()=>`<div id="grandSatu">${satuHTML()}</div>`;
document.addEventListener('toggle',e=>{if(e.target.classList?.contains('satu-isi'))satu.buka=e.target.open},true);
const satuMuat=o=>{Object.assign(satu,o,{buka:true});return paintSatu(true)};
ACT['satu-filter']=el=>satuMuat({f:el.dataset.v,o:0});
CHG['satu-filter']=el=>satuMuat({f:el.value,o:0});
ACT['satu-cari']=()=>satuMuat({q:$('#satuQ').value.trim(),o:0});
ACT['satu-prev']=async()=>{if(satu.o)await satuMuat({o:Math.max(0,satu.o-50)})};
ACT['satu-next']=async()=>{if(satu.d&&satu.o+50<satu.d.total_filtered)await satuMuat({o:satu.o+50})};
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing&&e.target.id==='satuQ'){e.preventDefault();ACT['satu-cari']().catch(ex=>toast(ex.message,true))}});
ACT['satu-ulang']=async()=>{
 if(!confirm('Hitung ulang gabungan Grand SO toko ini?\n\nStok sistem SKU yang ada di beberapa Grand SO dibagi ulang, supaya selisih gabungannya benar. Hitungan tim tidak berubah. SO yang sudah Approved tidak diubah.'))return;
 const d=await s88Rpc('grand_satu_ulang',{p_store:state.cov.store});if(!d)throw Error('Jalankan SQL 202612310088_grand_satu_kesatuan.sql di Supabase dulu.');
 toast(Number(d.baris)?`Gabungan dihitung ulang: ${n(d.baris)} item disesuaikan.`:'Gabungan sudah benar, tidak ada yang perlu disesuaikan.');await (s91State?showGrandCov():paintSatu(true));
};
// Tanda pada SKU yang sudah dihitung di jadwal Grand lain (Counting dan Validasi).
async function satuTandai(sel,cid,skus,masih,val){
 try{
  if(!skus.length||s88State===false)return;
  const d=await s88Rpc('grand_satu_item',{p_cycle:cid,p_skus:skus});if(!d?.items?.length||!masih())return;
  const no=await s88No(d.store);if(!masih())return;
  for(const x of d.items){
   const td=rowBySku(sel,x.sku)?.querySelector('td');if(!td)continue;td.querySelector('.satu-tag')?.remove();
   const lain=x.so.map(o=>`${escapeHTML(no(o))}: <b>${n(o.total)}</b>`).join(', ');
   const stok=val&&x.asli!=null?`Stok sistem toko ${n(x.asli)}, bagian SO ini ${n(x.bagian)}.`:'';
   td.insertAdjacentHTML('beforeend',lain?`<details class="satu-tag"><summary>✓ Sudah dihitung di ${n(x.so.length)} jadwal lain: <b>${n(x.so.reduce((a,o)=>a+(Number(o.total)||0),0))}</b></summary>${lain}. ${val?'Hitungan dijumlahkan.':'Isi hanya barang di area Anda, hitungan dijumlahkan.'} ${stok}</details>`:`<small class="satu-tag">${stok}</small>`);
  }
 }catch(ex){console.warn('Tanda gabungan Grand:',ex)}
}
// SKU yang juga ada di jadwal lain: diingatkan saat menyimpan, tidak ditolak.
async function grandIngatDobel(b,store,date,rule,teams){
 const d=await s88Rpc('grand_bentrok',{p_store:store,p_date:date,p_cycle:b.cycleId||null,p_rule:rule,p_teams:teams}).catch(()=>null);
 return Number(d?.baru_bentrok)?`\n\n${n(d.baru_bentrok)} SKU juga ada di ${n(d.so.length)} jadwal lain. Hitungannya dijumlahkan, jadi pastikan setiap pos menghitung area yang berbeda.`:'';
}
function grandRencanaHTML(list,inv,aktif=''){
 if(s88State!==false)return '';
 const rows=list.filter(r=>r.so_type==='GRAND');if(rows.length<2||!inv)return '';
 const total=grandJumlah(rows),lebih=total>inv;
 return `<details class="note ${lebih?'warning':'info'} small v-wait" id="grandRencana" ${lebih?'open':''}><summary><b>${lebih?`Periksa pembagian: ${n(rows.length)} Grand SO berisi ${n(total)} SKU, inventory ${n(inv)} SKU`:`Gabungan ${n(rows.length)} Grand SO: ${n(total)} dari ${n(inv)} SKU inventory`}</b></summary>
  ${lebih?`<p>SKU yang sama masuk ke beberapa SO, jadi akan dihitung berulang dan selisihnya tercatat di setiap BA. Sebelum dimulai, buka SO Schedule lalu Edit supaya tiap SO hanya berisi bagian timnya, atau pakai satu Grand SO dengan pilihan <b>Bagi per Tim / POS</b>. SO yang sudah berisi hitungan jangan dihapus.</p>`:''}
  <details class="rencana-isi"><summary>Lihat jumlah SKU tiap SO</summary>${rows.slice().sort((a,b)=>String(a.no).localeCompare(String(b.no))).map(r=>`<div class="nb-item"><div><b class="mono">${escapeHTML(r.no||'SO')}</b><small>${CYC_LAB[r.status]||escapeHTML(r.status)}${r.pic?' · '+escapeHTML(r.pic):''}</small></div><div><b>${n(r.scope_count)} SKU</b>${Number(r.scope_count)>=inv?' <span class="acc-low">seluruh inventory</span>':''}${aktif!==null&&aktif!==r.id?' '+btn('Buka','gcov-sch','outline sm',{id:r.id}):''}</div></div>`).join('')}</details></details>`;
}
function scopeCountCell(r){
 if(r.status==='SCHEDULED'&&grandAllItems(r)){
  const inv=invCount(r.store_code);
  return `<span title="Grand SO otomatis: semua item inventory dimasukkan saat Proses">${inv!=null?n(inv):n(r.scope_count)}</span><br><small class="muted">semua item</small>`;
 }
 return n(r.scope_count);
}
function grandPreviewHTML(g){
 if(!g)return '';
 return `<div class="g51-box">
  <div class="g51-stats"><div><small>Semua item</small><b>${n(g.total)}</b></div><div><small>Perlu dihitung toko</small><b>${n(g.total)}</b></div></div>
  <div class="small muted">Grand SO bersih: semua item dihitung, tidak dikaitkan dengan Partial SO.${Number(g.overlap_count)?` ${n(g.overlap_count)} item juga sedang ada di SO lain yang berjalan; tetap dimasukkan ke Grand.`:''}</div>
 </div>`;
}
// v52: Grand SO tidak lagi punya item "selesai otomatis dari Partial". Tidak ada permintaan tambahan.

/* ---------- Builder Partial / Grand SO ----------
   cats: Map(kategori -> Set(warna terpilih)). Set berisi pilihan eksplisit; null = belum dimuat (dianggap semua).
   Sebuah category yang dicentang wajib punya minimal satu warna. Jika semua warna dipilih, rule menyimpan kategori tanpa daftar warna. */
function newScope(){return{cats:new Map(),skus:new Set()}}
/* v104: form jadwal yang sama, tetapi hanya memuat item yang belum masuk jadwal Grand mana pun (SQL 104).
   Seluruh daftar item dibaca sekali saat form dibuka. Kategori, warna, pencarian, dan jumlah dihitung di perangkat,
   jadi mencentang tidak menambah beban server. Saat disimpan, server memeriksa ulang dan melewati item yang baru saja masuk jadwal lain. */
let s104State=null; // false = SQL 104 belum dijalankan
const SQL104='Jalankan SQL 202701020105_gabungan_104_105.sql di Supabase dulu.';
const luarOn=b=>!!b?.luar&&b.type==='GRAND'&&b.isi?.store===b.store;
async function s104Rpc(name,args){
 try{const d=await rpc(name,args);s104State=true;return d}
 catch(ex){if(!rpcMissing(ex,name))throw ex;s104State=false;state.online=true;return null}
}
async function isiMuat(b){
 const store=b.store,d=await s104Rpc('jadwal_isi',{p_store:store,p_type:'GRAND'});if(!d)return false;
 const jadwal=assignNo(d.jadwal.map(x=>({...x,no:''}))),nomor=await isiNomor(jadwal).then(()=>assignNo(jadwal)),kat=new Map();
 const items=d.items.map(([sku,nama,k,ending,,so])=>{const x={sku,name:nama||sku,category:d.kategori[k],ending:ending==null?undefined:ending,jd:so};let g=kat.get(x.category);if(!g)kat.set(x.category,g={category:x.category,count:0,luar:0,jd:new Map(),items:[]});g.count++;g.items.push(x);if(!so.length)g.luar++;so.forEach(i=>g.jd.set(i,(g.jd.get(i)||0)+1));return x});
 b.isi={store,jadwal:nomor,kat,items,luar:items.filter(x=>!x.jd.length).length};return true;
}
const jdNm=(b,i)=>{const r=b.isi.jadwal[i];return r?'SO-G '+r.no.split('-').slice(-2).join('-').replace(/^(\d\d)(\d\d)\d\d-/,'$1/$2 #'):'jadwal lain'};
const jdList=(b,m)=>[...m].sort((x,y)=>y[1]-x[1]).map(([i,k])=>`${jdNm(b,i)} (${n(k)})`);
const jdText=(b,m,max=3)=>{const l=jdList(b,m);return l.slice(0,max).join(', ')+(l.length>max?` +${n(l.length-max)} jadwal`:'')};
function isiWarna(b,cat){
 const m=new Map();
 for(const x of b.isi.kat.get(cat)?.items||[]){const c=x.warna??=colorName(x.name,x.category);let g=m.get(c);if(!g)m.set(c,g={color:c,sku_count:0,luar:0,jd:new Map()});g.sku_count++;if(!x.jd.length)g.luar++;x.jd.forEach(i=>g.jd.set(i,(g.jd.get(i)||0)+1))}
 return [...m.values()].sort((x,y)=>y.luar-x.luar||y.sku_count-x.sku_count||x.color.localeCompare(y.color));
}
// Item yang akan masuk jadwal menurut pilihan saat ini, sudah dibagi ke tim pertama yang cocok.
function luarIsi(b){
 const T=b.scopeMode==='TEAMS'?b.teams.map(t=>({name:(t.name||'').trim()||'Tim',scope:t.scope,skus:[]})):null,skus=[],dobel=[],sisa=[];
 const ikut=(s,x)=>s.skus.has(x.sku)||byCat(s,x);
 for(const x of b.isi.items){
  let ok;
  if(T){const t=T.find(t=>ikut(t.scope,x));if(t)t.skus.push(x.sku);ok=!!t}
  else ok=b.scopeMode==='ALL'?!x.jd.length:ikut(b.scope,x);
  if(ok){skus.push(x.sku);if(x.jd.length)dobel.push(x.sku)}else if(!x.jd.length)sisa.push(x);
 }
 return{skus,dobel,sisa,teams:T?T.map(t=>({name:t.name,skus:t.skus})):null};
}
function luarCari(b,q){
 const w=findWords(q),hit=x=>{const t=(x.name+' '+(x.category||'')).toUpperCase();return w.every(k=>t.includes(k))};
 const all=b.isi.items.filter(hit).sort((x,y)=>!!x.jd.length-!!y.jd.length),colors=[];
 for(const c of new Set(all.map(x=>x.category)))for(const g of isiWarna(b,c)){const t=((c||'')+' '+g.color).toUpperCase();if(g.luar&&w.every(k=>t.includes(k)))colors.push({category:c,color:g.color,count:g.luar,eligible:g.luar})}
 return{q,total:all.length,items:all.slice(0,FIND_MAX),colors:colors.slice(0,12)};
}
function luarPanelHTML(b){
 if(!b.isi.jadwal.length)return '<div class="note info small">Belum ada jadwal Grand SO di toko ini.</div>';
 return `<details class="jd-panel" ${b.jdBuka?'open':''}><summary><b>${n(b.isi.items.length-b.isi.luar)} item sudah masuk ${n(b.isi.jadwal.length)} jadwal</b></summary><div class="jd-list">${b.isi.jadwal.map((r,i)=>`<button type="button" data-act="b-jd" data-i="${i}"><span><b class="mono">${escapeHTML(r.no)}</b><small>${escapeHTML((r.tim||[]).join(', ')||r.notes||'')}${(r.tim||[]).length||r.notes?' · ':''}${CYC_LAB[r.status]||'Approved'}</small></span><b>${n(r.jml)} item</b></button>`).join('')}</div></details>`;
}
document.addEventListener('toggle',e=>{if(e.target.matches?.('#builder .jd-panel')&&state.builder)state.builder.jdBuka=e.target.open},true);
ACT['b-jd']=async el=>{
 const b=state.builder;if(!luarOn(b))return;const i=Number(el.dataset.i),r=b.isi.jadwal[i],all=b.isi.items.filter(x=>x.jd.includes(i));
 const ov=nbModal('jdBox',escapeHTML(r.no),`${n(r.jml)} item di jadwal ini`,`<input type="search" class="input" id="jdQ" placeholder="Cari nama atau kategori" aria-label="Cari item" autocomplete="off"/><div id="jdIsi"></div>`);
 const draw=()=>{const w=findWords($('#jdQ').value),l=w.length?all.filter(x=>{const t=(x.name+' '+(x.category||'')).toUpperCase();return w.every(k=>t.includes(k))}):all;
  $('#jdIsi').innerHTML=`<p class="small muted">${l.length>200?`Tampil 200 dari ${n(l.length)} item, tambah kata untuk mempersempit.`:`${n(l.length)} item`}</p>${l.slice(0,200).map(x=>`<div class="nb-item"><div><b>${escapeHTML(x.name)}</b><small>${escapeHTML(String(x.category||'').trim()||'(Tanpa kategori)')}</small></div>${x.jd.length>1?`<div class="small">juga di ${escapeHTML(x.jd.filter(k=>k!==i).map(k=>jdNm(b,k)).join(', '))}</div>`:''}</div>`).join('')}`};
 draw();ov.addEventListener('input',draw);
};
CHG['b-luar']=async el=>{
 const b=state.builder;if(!b)return;const on=el.checked;el.disabled=true;
 try{if(on&&b.isi?.store!==b.store&&!await isiMuat(b)){toast(SQL104,true);el.checked=false;return}}
 catch(ex){el.checked=false;throw ex}finally{el.disabled=false}
 if(state.builder!==b)return;
 b.luar=on;luarReset(b);await renderScope();
};
// Pilihan dimulai dari awal saat cara memilih berganti, supaya kategori yang tercentang tidak berbeda arti.
function luarReset(b){b.scope=newScope();b.teams=b.teams.map(t=>({name:t.name,scope:newScope()}));b.stats=new Map();b.statsErrors=new Map();b.openCats=new Set();b.catList=null;b.hafal=null;b.previewResult=null}
function scopeFromRule(rule){
 const s=newScope();
 if(rule){
  (rule.categories||[]).forEach(c=>{const cols=(rule.colors||{})[c];s.cats.set(c,cols&&cols.length?new Set(cols):null)});
  (rule.skus||[]).forEach(x=>s.skus.add(x));
 }
 return s;
}
function ruleOf(scope,stats,b=state.builder){
 const categories=[...scope.cats.keys()];const colors={};
 for(const [cat,set] of scope.cats){
  if(!set)continue;
  const list=stats.get(cat)||[];
  const all=list.filter(x=>pickable(b,x)>0).map(x=>x.color);
  if(set.size&&(!all.length||set.size<all.length||all.length<list.length))colors[cat]=[...set]; // v94: warna belum selesai dimuat: pilihan warna tidak boleh hilang
 }
 return{categories,colors,skus:[...scope.skus]};
}
const isEmptyRule=r=>!r.categories.length&&!r.skus.length;
// v48: Partial otomatis memilih semua kategori toko, server hanya memasukkan
// item yang eligible (rasio terendah toko) ke scope_skus saat Create/Preview.
function autoPendingRule(b){
 if(b.type==='GRAND')return {};
 return {categories:(b.catList||[]).map(x=>x.category).filter(c=>String(c||'').trim()),colors:{},skus:b.inv?.store===b.store?b.inv.no_category||[]:[]}; // v63: item tanpa kategori ikut lewat namanya
}

function ownerScope(b,owner){return owner==='main'?b.scope:b.teams[Number(owner)]?.scope}
function teamsPayload(b){return b.teams.map(t=>({name:(t.name||'').trim()||'Tim',rule:ruleOf(t.scope,b.stats,b)}))}
function openBuilder(type,cycle,o={}){
 const sc=state.sch;const edit=!!cycle;
 if(g59State===false)g59State=null; // SQL 059 mungkin baru dijalankan: periksa lagi
 const b={mode:edit?'edit':'create',cycleId:cycle?.id||null,type:edit?cycle.so_type:(type||'GRAND'),store:edit?cycle.store_code:(o.store||sc.store||state.store||state.stores[0]?.code||''),
  scopeMode:'ALL',scope:newScope(),teams:[],stats:new Map(),statsErrors:new Map(),openCats:new Set(),catList:null,timer:null,previewSeq:0,previewResult:null,saveError:'',autoPartial:edit?cycle.grand_auto!==false:true,grand:null,luar:!edit&&!!o.luar,isi:o.isi||null,dari:o.dari||'',jdBuka:!!o.luar};
 if(edit){
  b.scope=scopeFromRule(cycle.scope_rule);
  b.teams=(cycle.team_map||[]).map(t=>({name:t.name,scope:scopeFromRule(t.rule)}));
  b.scopeMode=b.teams.length?'TEAMS':(cycle.scope_rule?'SCOPE':'ALL');
 }else{
  b.scopeMode='ALL'; // v48: Grand dan Partial otomatis merujuk sisa putaran SO toko
 }
 state.builder=b;
 const ov=document.createElement('div');ov.id='builder';ov.className='modal-bg';
 ov.innerHTML=`<div class="modal">
  <div class="modal-head"><div><h3>${edit?'Edit Jadwal SO':'Buat Jadwal SO Baru'}</h3><p>${edit?escapeHTML(cycle.no||''):o.luar?'Dari item yang belum masuk jadwal.':'Pilih toko, jadwal, dan scope SO sebelum menyimpan.'}</p></div><button class="x" data-act="b-close" title="Tutup">×</button></div>
  <div class="builder">
   <div class="bcol" id="bCol">
    <div class="step"><span>1</span><h4>Jadwal & Scope</h4></div>
    <label class="field">Toko *<select id="bStore" class="input" data-change="b-store" ${edit?'disabled':''}>${state.stores.map(s=>`<option value="${escapeHTML(s.code)}" ${s.code===b.store?'selected':''}>${escapeHTML(s.name)}</option>`).join('')}</select></label>
    <div class="field"><span>Jenis SO *</span><div class="seg"><button class="${b.type==='GRAND'?'on':''}" data-act="b-type" data-v="GRAND">Grand SO</button><button class="${b.type==='PARTIAL'?'on':''}" data-act="b-type" data-v="PARTIAL">Partial SO</button></div></div>
    <div class="grid3">
     <label class="field">Tanggal *<input type="date" id="bDate" class="input" value="${edit?(cycle.planned_date||''):iso(new Date())}" data-change="b-field"/></label>
     <label class="field">Jam mulai<input type="time" id="bStart" class="input" value="${edit?(cycle.start_time||'').slice(0,5):''}" data-change="b-field"/></label>
     <label class="field">Jam selesai<input type="time" id="bEnd" class="input" value="${edit?(cycle.end_time||'').slice(0,5):''}" data-change="b-field"/></label>
    </div>
    <label class="field">Catatan<input id="bNotes" class="input" maxlength="500" value="${escapeHTML(edit?(cycle.notes||''):'')}"/></label>
    <div id="bApproverSlot"></div>
    <div id="bScope"></div>
    <div id="bPosTeam"></div>
   </div>
   <div class="pcol" id="pCol"><div class="step"><span>2</span><h4>Preview Schedule</h4></div><div id="bPreview"></div></div>
  </div>
  <div class="modal-foot"><div id="bSaveStatus" class="builder-save-status" role="alert" aria-live="assertive"></div><button class="btn outline" data-act="b-close">Batal</button><button class="btn primary" data-act="b-save">${edit?'Simpan Perubahan':'Create Schedule'}</button></div>
 </div>`;
 document.body.appendChild(ov);
 renderScope().catch(ex=>toast(ex.message,true));
 ptBuilderLoad(b).catch(ex=>toast(ex.message,true));
}
function closeBuilder(){document.getElementById('builder')?.remove();state.builder=null}
ACT['b-close']=()=>closeBuilder();
ACT['b-type']=async el=>{const b=state.builder;if(!b)return;if(b.luar){b.luar=false;luarReset(b)}b.type=el.dataset.v;if(b.type==='GRAND')await g59Ready(b.store);else{const k=dropLocked(b);if(k)toast(`${n(k)} kategori dilepas karena semua itemnya terkunci di Partial SO.`,true)}if(state.builder!==b)return;$$('#bCol [data-act="b-type"]').forEach(x=>x.classList.toggle('on',x.dataset.v===b.type));await renderScope()};
ACT['b-mode']=async el=>{const b=state.builder;if(!b)return;b.scopeMode=el.dataset.v;if(b.scopeMode==='TEAMS'&&!b.teams.length)b.teams.push({name:'POS 1',scope:newScope()});await renderScope()};
CHG['b-store']=async el=>{const b=state.builder;if(!b)return;b.store=el.value;b.scope=newScope();b.teams=[];b.stats=new Map();b.statsErrors=new Map();b.openCats=new Set();b.catList=null;b.isi=null;b.inv=null;b.hafal=null;b.previewResult=null;b.saveError='';ptBuilderLoad(b).catch(ex=>toast(ex.message,true));await renderScope()};
CHG['b-field']=()=>schedulePreview();

// v59: pindah dari Grand ke Partial -> buang warna yang terkunci putaran dari pilihan
function dropLocked(b){
 let dropped=0;
 for(const s of [b.scope,...b.teams.map(t=>t.scope)])for(const [cat,set] of s.cats){
  if(!set||!b.stats.has(cat)||b.statsErrors?.has(cat))continue;
  const ok=new Set(eligibleColors(b,cat));const keep=new Set([...set].filter(c=>ok.has(c)));
  if(keep.size)s.cats.set(cat,keep);else{s.cats.delete(cat);dropped++}
 }
 return dropped;
}
const warnaCache=new Map(); // v96: rincian warna per toko dan kategori, 2 menit
async function ensureStats(b,cats){
 const need=cats.filter(c=>!b.stats.has(c)||b.statsErrors?.has(c));
 if(luarOn(b)){need.forEach(c=>b.stats.set(c,isiWarna(b,c)));return}
 const store=b.store,stats=b.stats;
 // Batasi kueri berat supaya 20-40 category tidak dibaca sekaligus oleh database.
 let cursor=0;
 const worker=async()=>{
  while(cursor<need.length){
   const c=need[cursor++];
   if(b.store!==store||b.stats!==stats)return;
   try{
    const kw=store+'|'+c,hw=warnaCache.get(kw),response=hw&&Date.now()-hw.at<120000&&!b.statsErrors?.has(c)?hw.d:await rpc('color_stats',{p_store:store,p_category:c});if(response!==hw?.d)warnaCache.set(kw,{at:Date.now(),d:response});
    if(response.length&&Number(response[0].version)<48)throw Error('Jalankan SQL 046 (v48) agar status warna sesuai prioritas rasio seluruh toko.');
    const list=response.slice().sort((x,y)=>y.sku_count-x.sku_count||x.color.localeCompare(y.color));
    if(b.store===store&&b.stats===stats){stats.set(c,list);b.statsErrors?.delete(c)}
   }catch(ex){
    if(b.store===store&&b.stats===stats){stats.set(c,[]);(b.statsErrors??=new Map()).set(c,ex.message);toast(ex.message,true)}
   }
  }
 };
 await Promise.all(Array.from({length:Math.min(3,need.length)},worker));
}
// Set kosong dari null (belum dimuat) -> semua warna, dipanggil setelah stats tersedia
function eligibleColors(b,cat){
 return (b.stats.get(cat)||[]).filter(x=>pickable(b,x)>0).map(x=>x.color);
}
// v60: null = semua warna kategori itu. Dipertahankan selama rincian warnanya belum dibuka.
function materialize(b,scope,cat){
 const set=scope.cats.get(cat);
 if(!b.stats.has(cat)||b.statsErrors?.has(cat))return set;
 if(set===null||set===undefined){scope.cats.set(cat,new Set(eligibleColors(b,cat)));return scope.cats.get(cat)}
 return set;
}
function ownerKey(owner,cat){return owner+'|'+cat}
function colorPanelHTML(owner,cat,set,list){
 if(!list)return '<div class="color-panel small muted">Memuat warna…</div>';
 const b=state.builder;
 if(b?.statsErrors?.has(cat))return `<div class="note warning">Data warna gagal dimuat: ${escapeHTML(b.statsErrors.get(cat))}. <button class="link-btn" data-act="b-color-retry" data-owner="${escapeHTML(owner)}" data-cat="${escapeHTML(cat)}">Coba lagi</button></div>`;
 if(!list.length)return '<div class="color-panel small muted">Tidak ada item pada category ini.</div>';
 const count=set?set.size:0;
 const luar=luarOn(b),free=grandFree(b)&&!luar,available=list.filter(x=>pickable(b,x)>0);
 const head=`<div class="cp-head"><span class="small"><b>Warna ${escapeHTML(cat)}</b> — ${n(count)} dipilih · ${n(available.length)} ${free?'warna':'bisa dijadwalkan'}</span>
  <span class="cp-actions"><button class="link-btn" data-act="b-color-all" data-owner="${escapeHTML(owner)}" data-cat="${escapeHTML(cat)}">${free?'Pilih semua':'Pilih yang bisa'}</button><button class="link-btn muted-link" data-act="b-color-clear" data-owner="${escapeHTML(owner)}" data-cat="${escapeHTML(cat)}">Kosongkan</button></span></div>`;
 return `<div class="color-panel">${head}<div class="crow-grid">${list.map(x=>{
   const elig=pickable(b,x),total=Number(x.sku_count??0);
   const locked=Math.max(0,total-elig),canSelect=elig>0;
   const checked=!!set&&set.has(x.color);
   const hex=colorHex(x.color),dk=isDarkHex(hex);
   const style=dk?`background:${hex};border-color:${hex}`:`background:linear-gradient(90deg,${hex}40,${hex}14);border-color:${hex}88`;
   const historyReview=Number(x.history_review_count??0),ratioGap=Number(x.ratio_gap_count??0);
   const repeatReady=!free && !!x.ready_next_round && elig>0;
   const roundLabel=repeatReady?`<span class="crow-round" title="Rasio seluruh toko sudah memenuhi putaran sebelumnya; warna ini dapat SO ulang">Siap SO ulang · putaran ${n(x.next_round)}</span>`:'';
   const note=free||luar?'':roundLabel+(historyReview?`<span class="crow-review" title="Riwayat terarsip/belum dapat diverifikasi: audit sebelum mengubah rasio">Perlu verifikasi: ${n(historyReview)}</span>`:'')+(ratioGap?`<span class="crow-review crow-reconciled" title="Rasio tampil dikoreksi secara logis dari detail SO yang lengkap; data historis tidak diubah">Rekonsiliasi: ${n(ratioGap)}</span>`:'');
   return `<label class="crow ${checked?'on':''} ${dk?'dk':''} ${canSelect?'':'crow-locked'}" style="${style}"><span class="crow-top"><input type="checkbox" data-change="b-color" data-owner="${escapeHTML(owner)}" data-cat="${escapeHTML(cat)}" value="${escapeHTML(x.color)}" ${checked?'checked':''} ${canSelect?'':'disabled'} /><span class="cname">${escapeHTML(x.color)}</span></span><span class="crow-bot"><small>${luar?`${n(elig)} belum masuk`:free?`${n(total)} item`:`${n(elig)} bisa di-SO`}${locked>0?luar?` · ${n(locked)} sudah`:` · ${n(locked)} terkunci`:''}</small><em>${luar?escapeHTML(jdText(b,x.jd,2)):`${n(x.belum_count??0)} belum hitung fisik · ${n(x.sudah_count??0)} pernah SO${Number(x.skipped_count??0)>0?` · ${n(x.skipped_count)} dilewati`:''}`}</em>${note}</span></label>`
 }).join('')}</div></div>`;
}
const catCount=(b,cat)=>Number(b.catList?.find(c=>c.category===cat)?.count||0);
// Item tanpa kategori tidak dikenal aturan kategori di server; hanya ikut lewat mode Otomatis / item manual.
const namedCats=b=>luarOn(b)?b.catList.filter(c=>c.luar).map(c=>c.category):(b.catList||[]).map(c=>c.category).filter(c=>String(c||'').trim());
const catOpen=(b,owner,cat)=>b.openCats.has(ownerKey(owner,cat));
function catBlockHTML(b,owner,cat,scope){
 const on=scope.cats.has(cat),open=catOpen(b,owner,cat);const set=scope.cats.get(cat);const list=b.stats.get(cat);
 const g=luarOn(b)?b.isi.kat.get(cat):null,bisa=g?g.luar>0:!!String(cat||'').trim();
 let sub=g?g.luar===g.count?n(g.count)+' item':`${n(g.luar)} belum masuk dari ${n(g.count)} item`:n(catCount(b,cat))+' item';
 if(on&&!set)sub+=' · semua warna';
 else if(on)sub=list?n(set.size)+' dari '+n(g?eligibleColors(b,cat).length:list.length)+' warna':'memuat…';
 return `<div class="cat-block ${on?'on':''} ${open?'open':''}" data-blk="${escapeHTML(ownerKey(owner,cat))}"><div class="cat-row"><label class="cat ${on?'on':''}"><input type="checkbox" data-change="b-cat" data-owner="${escapeHTML(owner)}" value="${escapeHTML(cat)}" ${on?'checked':''} ${bisa?'':'disabled'}/><span><b>${escapeHTML(String(cat||'').trim()?cat:'(Tanpa kategori)')}</b><small>${sub}</small>${g?.jd.size?`<small class="cat-jd">Sudah di ${escapeHTML(jdText(b,g.jd))}</small>`:''}<small class="cat-used">${escapeHTML(catUsedText(b,owner,cat))}</small></span></label><button type="button" class="link-btn cat-more" data-act="b-cat-open" data-owner="${escapeHTML(owner)}" data-cat="${escapeHTML(cat)}" aria-expanded="${open}">${open?'Tutup ▴':'Warna ▾'}</button></div>${open?colorPanelHTML(owner,cat,set,list):''}</div>`;
}
// Per tim: item masuk ke tim pertama yang cocok, jadi tandai kategori yang juga dipilih tim lain.
function catUsedText(b,owner,cat){
 if(owner==='main')return '';
 const by=b.teams.filter((t,i)=>String(i)!==owner&&t.scope.cats.has(cat)).map(t=>t.name||'Tim');
 return by.length?'dipilih juga: '+by.join(', '):'';
}
// v60: pilih semua / beberapa kategori sekaligus, untuk Category & Warna dan tiap tim/POS.
function catBarHTML(b,owner){
 if(!b.catList?.length)return '';
 const o=escapeHTML(owner);
 return `<div class="cat-bar" data-bar="${o}"><label class="cat-all"><input type="checkbox" data-change="b-cat-all" data-owner="${o}"/><b>Pilih semua kategori</b></label><span class="small muted cat-n"></span><span class="cp-actions">${owner!=='main'&&b.teams.length>1?`<button type="button" class="link-btn" data-act="b-cat-rest" data-owner="${o}">Pilih sisa tim lain</button>`:''}<button type="button" class="link-btn muted-link" data-act="b-cat-clear" data-owner="${o}">Kosongkan</button></span></div>`;
}
function paintCatBars(){
 const b=state.builder;if(!b?.catList)return;
 for(const el of $$('#builder [data-bar]')){
  const sc=ownerScope(b,el.dataset.bar);if(!sc)continue;
  const list=namedCats(b),k=list.filter(c=>sc.cats.has(c)).length,all=list.length,box=el.querySelector('input');
  box.checked=k===all;box.indeterminate=k>0&&k<all;
  el.querySelector('.cat-n').textContent=`${n(k)} dari ${n(all)} dipilih`;
 }
 for(const el of $$('#builder [data-blk]')){
  const [owner,...c]=el.dataset.blk.split('|');el.querySelector('.cat-used').textContent=catUsedText(b,owner,c.join('|'));
 }
 paintFinds();
}
// Tambahkan kategori ke pilihan. Pilihan warna yang sudah ada tidak diubah.
// Grand: tidak perlu membaca warna. Partial: warna dibaca supaya kategori yang seluruhnya terkunci dilewati.
async function pickCats(b,scope,cats){
 const add=cats.filter(c=>!scope.cats.has(c)),store=b.store,free=grandFree(b);
 if(!free)await ensureStats(b,add);
 if(state.builder!==b||b.store!==store||grandFree(b)!==free)return null;
 const locked=[];
 for(const c of add){
  if(free||b.statsErrors?.has(c)){scope.cats.set(c,null);continue}
  const ok=eligibleColors(b,c);
  if(ok.length)scope.cats.set(c,new Set(ok));else locked.push(c);
 }
 return locked;
}
async function pickMany(owner,cats){
 const b=state.builder,scope=b&&ownerScope(b,owner);if(!scope)return;
 $$('#builder .cat-bar input,#builder .cat-bar button').forEach(x=>x.disabled=true);
 const el=$$('#builder [data-bar]').find(x=>x.dataset.bar===owner)?.querySelector('.cat-n');if(el&&!grandFree(b))el.textContent='Memeriksa kategori…';
 let locked;
 try{locked=await pickCats(b,scope,cats)}finally{if(state.builder===b)await renderScope()}
 if(locked?.length)toast(`${n(locked.length)} kategori dilewati karena semua itemnya masih terkunci: ${locked.slice(0,5).join(', ')}${locked.length>5?', …':''}.`,true);
}
function catBlocksHTML(b,owner,scope){
 if(!b.catList)return '<div class="empty small">Memuat category…</div>';
 if(!b.catList.length)return '<div class="empty small">Belum ada category pada inventory toko ini.</div>';
 return b.catList.map(c=>catBlockHTML(b,owner,c.category,scope)).join('');
}
function teamCardsHTML(b){
 if(!b.teams.length)return '<div class="empty small">Belum ada tim/POS. Tambahkan tim, lalu pilih category dan warna untuk tiap tim.</div>';
 return b.teams.map((t,i)=>`<div class="team-card">
   <div class="team-head"><span class="team-no">${i+1}</span><input class="input" value="${escapeHTML(t.name)}" maxlength="60" data-change="b-team-name" data-idx="${i}" placeholder="Nama tim / POS"/><button class="btn danger" data-act="b-team-del" data-idx="${i}">Hapus</button></div>
   ${findHTML(b,String(i))}
   ${catBarHTML(b,String(i))}
   <div class="cat-grid">${catBlocksHTML(b,String(i),t.scope)}</div>
   <div class="small muted team-count" id="tc${i}">Belum dihitung</div>
 </div>`).join('');
}
// Scroll: simpan posisi semua induk scrollable, pulihkan setelah render ulang
function scrollSnap(el){const arr=[];let p=el;while(p&&p!==document.body){if(p.scrollTop)arr.push([p,p.scrollTop]);p=p.parentElement}return arr}
function scrollRestore(arr){arr.forEach(([p,t])=>{p.scrollTop=t})}
// Render ulang satu blok category saja (tidak menyentuh area scroll lain)
function redrawBlock(owner,cat){
 const b=state.builder;const scope=ownerScope(b,owner);if(!scope)return;
 const el=$$('#builder [data-blk]').find(x=>x.dataset.blk===ownerKey(owner,cat));
 if(!el){renderScope();return}
 const tmp=document.createElement('div');tmp.innerHTML=catBlockHTML(b,owner,cat,scope);
 el.replaceWith(tmp.firstElementChild);
 paintCatBars();updateCatSummary();schedulePreview();
}
function updateCatSummary(){
 const b=state.builder;if(!b)return;
 const el=$('#catSum');if(!el)return;
 const part=[...b.scope.cats].filter(([c,s])=>s&&s.size<(b.stats.get(c)||[]).length).length;
 el.textContent=`${n(b.scope.cats.size)} kategori dipilih${part?` (${n(part)} hanya sebagian warna)`:''} · ${n(b.scope.skus.size)} item satuan`;
}
async function renderScope(){
 if(state.builder)fillApprover(state.builder).catch(()=>{});
 const b=state.builder;if(!b)return;const box=$('#bScope');if(!box)return;
 const modes=[['ALL',b.type==='GRAND'?'Otomatis: Semua Item':'Otomatis: Sisa SO'],['SCOPE','Category & Warna'],['TEAMS','Bagi per Tim / POS']];
 if(!modes.some(m=>m[0]===b.scopeMode))b.scopeMode=modes[0][0];
 if(b.luar&&b.type==='GRAND'&&b.isi?.store!==b.store){const store=b.store;if(!await isiMuat(b)){b.luar=false;toast(SQL104,true)}if(state.builder!==b||b.store!==store)return}
 if(!b.catList&&luarOn(b)){
  const store=b.store;b.inv??=await nb63Inv(store).catch(()=>null);if(state.builder!==b||b.store!==store)return;
  b.catList=[...b.isi.kat.values()].map(({category,count,luar})=>({category,count,luar})).sort((x,y)=>!!y.luar-!!x.luar||String(x.category).localeCompare(String(y.category)));
 }
 if(!b.catList){
  const store=b.store,[cats,inv]=await Promise.all([rpc('categories',{p_store:store}),nb63Inv(store).catch(()=>null)]);
  if(state.builder!==b||b.store!==store)return;
  b.catList=cats;b.inv=inv;
 }
 if(b.type==='GRAND')await g59Ready(b.store);
 if(state.builder!==b)return;
 const free=grandFree(b),luar=luarOn(b);
 const allScopes=[b.scope,...b.teams.map(t=>t.scope)];
 // Grand: warna hanya dibaca untuk kategori yang dibuka atau yang dipilih sebagian warnanya.
 const cats=new Set([...b.openCats].map(k=>k.slice(k.indexOf('|')+1)));
 allScopes.forEach(s=>s.cats.forEach((set,c)=>{if(!free||set)cats.add(c)}));
 await ensureStats(b,[...cats]);
 if(state.builder!==b)return;
 allScopes.forEach((s,i)=>{for(const c of [...s.cats.keys()])if(s.cats.get(c)===null&&(!free||catOpen(b,i?String(i-1):'main',c))&&materialize(b,s,c)?.size===0)s.cats.delete(c)});
 if(luar)modes[0][1]='Semua yang Belum Masuk';
 const modeSeg=`<div class="field"><span>Cara SO *</span><div class="seg">${modes.map(([v,l])=>`<button class="${b.scopeMode===v?'on':''}" data-act="b-mode" data-v="${v}">${l}</button>`).join('')}</div></div>`;
 let body='';
 if(b.scopeMode==='ALL'&&luar){
  body=`<div class="scope-box"><b>${b.isi.luar?`Semua ${n(b.isi.luar)} item yang belum masuk jadwal`:'Semua item toko sudah masuk jadwal'}</b><p class="small muted">${b.isi.luar?'Semuanya dijadikan satu jadwal. Untuk memilih sebagian, buka Category &amp; Warna atau Bagi per Tim / POS.':'Tidak ada item yang tertinggal. Hapus centang di atas bila ingin membuat jadwal dari semua item.'}</p></div>`;
 }else if(b.scopeMode==='ALL'){
  if(b.type==='GRAND')body=`<div class="scope-box"><b>Otomatis: SEMUA item inventory toko</b><p class="small muted">Saat Proses, seluruh item inventory dimasukkan ke Grand SO. Grand SO berdiri sendiri: tidak dibatasi putaran, tidak dikurangi item Partial SO, dan tidak ada item yang selesai otomatis. Semua item diisi toko (qty empat posisi) dan menjadi acuan BA secara keseluruhan.</p></div>`;
  else body=`<div class="scope-box"><b>Otomatis: hanya item yang masih wajib SO pada putaran toko</b><p class="small muted">Item yang rasionya sudah lebih tinggi tidak dimasukkan ke jadwal selama masih ada item tertinggal di toko. Jika seluruh item telah menyelesaikan putaran, putaran berikutnya tersedia otomatis. Untuk memilih sebagian, buka Category &amp; Warna atau Bagi per Tim/POS.</p><p class="small muted">Stok sistem diambil saat SO dimulai (Proses) dan ikut diperbarui jika inventory di-upload ulang, sampai SO di-SUBMIT store. Setelah SUBMIT, system dikunci. Pilih Category & Warna atau Bagi per Tim / POS bila SO hanya sebagian.</p></div>`;
 }else if(b.scopeMode==='SCOPE'){
  body=`<div class="scope-box">
    <div class="scope-head"><b>Category & Warna</b></div>
    <p class="small muted">Centang satu, beberapa, atau semua kategori. Semua warnanya langsung ikut; klik "Warna" bila hanya sebagian warna yang di-SO. ${luar?'Kategori hanya memuat item yang belum masuk jadwal. Item yang sudah ada di jadwal lain bisa ditambah satu per satu lewat kotak cari bila memang dihitung di dua tempat.':free?'Grand SO: semua item bisa dipilih, termasuk yang sudah pernah SO.':'Hanya item pada rasio terendah seluruh toko yang bisa dipilih. Item yang sudah lebih dahulu SO tetap terkunci sampai seluruh item toko menyelesaikan putaran; rasio tidak direset.'}</p>
    <div class="small" id="catSum"></div>
    ${findHTML(b,'main')}
    ${catBarHTML(b,'main')}
    <div class="cat-grid">${catBlocksHTML(b,'main',b.scope)}</div>
   </div>`;
 }else{
  body=`<div class="scope-box">
    <div class="scope-head"><b>Pembagian Tim / POS</b><span class="small muted">Setiap item masuk ke tim pertama yang category/warnanya cocok. Item di luar semua tim tidak di-SO.${luar?' Kategori hanya memuat item yang belum masuk jadwal.':free?' Grand SO: semua item bisa dipilih, termasuk yang sudah pernah SO.':''}</span></div>
    <div class="teams">${teamCardsHTML(b)}</div>
    <button class="btn outline" data-act="b-team-add">+ Tambah Tim / POS</button>
   </div>`;
 }
 const snap=scrollSnap(box);
 if(b.type==='GRAND'&&!free&&b.scopeMode!=='ALL')body='<div class="note warning">SQL 059 belum dijalankan di Supabase, jadi item yang sudah pernah SO masih terkunci di Grand SO.</div>'+body;
 const luarBox=b.type==='GRAND'&&b.mode==='create'&&s104State!==false?`<label class="luar-saklar ${b.luar?'on':''}"><input type="checkbox" data-change="b-luar" ${b.luar?'checked':''}/><span><b>Hanya item yang belum masuk jadwal</b><small>${luar?`${n(b.isi.luar)} dari ${n(b.isi.items.length)} item toko belum masuk jadwal Grand SO mana pun`:'Centang untuk melihat item mana yang sudah ada di jadwal lain'}</small></span></label>${luar?luarPanelHTML(b)+(b.isi.luar&&b.isi.jadwal.some(x=>x.status==='SCHEDULED'||x.status==='COUNTING')?`<p class="small">${btn('Masukkan ke jadwal yang ada','luar-ke-ada','link-btn').replace('btn link-btn','link-btn')}</p>`:''):''}`:'';
 box.innerHTML=luarBox+modeSeg+body;
 scrollRestore(snap);
 if(b.scopeMode==='SCOPE')updateCatSummary();
 paintCatBars();
 ptDraw('b');
 updatePreview();
}
CHG['b-cat']=async el=>{
 const b=state.builder;const owner=el.dataset.owner,cat=el.value;const scope=b&&ownerScope(b,owner);if(!scope)return;
 if(el.checked){
  const locked=await pickCats(b,scope,[cat]);if(!locked)return;
  if(locked.length){b.openCats.add(ownerKey(owner,cat));toast(`Semua item ${cat} masih terkunci di putaran ini, jadi belum bisa dipilih.`,true)}
  else if(catOpen(b,owner,cat))materialize(b,scope,cat);
 }else scope.cats.delete(cat);
 redrawBlock(owner,cat);
};
ACT['b-cat-open']=async el=>{
 const b=state.builder;const owner=el.dataset.owner,cat=el.dataset.cat;const scope=b&&ownerScope(b,owner);if(!scope)return;
 const key=ownerKey(owner,cat);
 if(b.openCats.has(key)){b.openCats.delete(key);redrawBlock(owner,cat);return}
 b.openCats.add(key);redrawBlock(owner,cat);
 await ensureStats(b,[cat]);
 if(state.builder!==b||ownerScope(b,owner)!==scope)return;
 if(scope.cats.has(cat))materialize(b,scope,cat);
 redrawBlock(owner,cat);
};
CHG['b-cat-all']=async el=>{
 const b=state.builder,scope=b&&ownerScope(b,el.dataset.owner);if(!scope||!b.catList)return;
 if(el.checked)await pickMany(el.dataset.owner,namedCats(b));
 else{scope.cats=new Map();await renderScope()}
};
ACT['b-cat-rest']=async el=>{
 const b=state.builder,owner=el.dataset.owner;if(!b?.catList)return;
 const used=new Set(b.teams.flatMap((t,i)=>String(i)===owner?[]:[...t.scope.cats.keys()]));
 const rest=namedCats(b).filter(c=>!used.has(c));
 if(!rest.length)return toast('Semua kategori sudah dipilih tim lain.',true);
 await pickMany(owner,rest);
};
ACT['b-cat-clear']=async el=>{const b=state.builder,scope=b&&ownerScope(b,el.dataset.owner);if(!scope)return;scope.cats=new Map();await renderScope()};
ACT['b-color-retry']=async el=>{const b=state.builder;const owner=el.dataset.owner,cat=el.dataset.cat;const s=b&&ownerScope(b,owner);if(!s)return;b.stats.delete(cat);b.statsErrors?.delete(cat);await ensureStats(b,[cat]);if(state.builder!==b)return;if(s.cats.get(cat)===null)materialize(b,s,cat);redrawBlock(owner,cat)};
ACT['b-color-all']=async el=>{const b=state.builder;const owner=el.dataset.owner,cat=el.dataset.cat;const s=b&&ownerScope(b,owner);if(!s)return;const ok=eligibleColors(b,cat);if(ok.length)s.cats.set(cat,new Set(ok));redrawBlock(owner,cat)};
ACT['b-color-clear']=async el=>{const b=state.builder;const owner=el.dataset.owner,cat=el.dataset.cat;const s=b&&ownerScope(b,owner);if(!s)return;s.cats.delete(cat);redrawBlock(owner,cat)};
CHG['b-color']=async el=>{
 const b=state.builder;const owner=el.dataset.owner,cat=el.dataset.cat;const s=b&&ownerScope(b,owner);if(!s)return;
 if(!s.cats.has(cat))s.cats.set(cat,new Set()); // memilih warna langsung = kategori ikut terpilih
 const set=materialize(b,s,cat);if(!set)return;
 if(el.checked){if(!eligibleColors(b,cat).includes(el.value)){el.checked=false;toast('Warna belum bisa di-SO. Gunakan Buka Kunci Master jika memang perlu.',true);return}set.add(el.value)}else set.delete(el.value);
 if(!set.size)s.cats.delete(cat);
 redrawBlock(owner,cat);
};
/* v63: satu kotak cari untuk kategori, warna, dan item. Hasilnya langsung bisa dicentang. */
const FIND_MAX=40;
const findWords=q=>String(q||'').toUpperCase().trim().split(/\s+/).filter(Boolean);
function findHTML(b,owner){
 if(!b.catList?.length)return '';
 const o=escapeHTML(owner),q=ownerScope(b,owner)?.q||'';
 return `<div class="find"><input type="search" class="input" data-find-q="${o}" value="${escapeHTML(q)}" maxlength="120" autocomplete="off" placeholder="Cari kategori, warna, atau nama item" aria-label="Cari kategori, warna, atau nama item"/><div data-find-out="${o}" aria-live="polite"></div></div>`;
}
// Item sudah ikut lewat kategori/warna yang dicentang (warna dibaca sama seperti fungsi SQL-nya).
function byCat(scope,x){
 if(x.jd?.length||!scope.cats.has(x.category))return false;
 const set=scope.cats.get(x.category);return !set||set.has(colorName(x.name,x.category));
}
// Item masuk ke tim pertama yang cocok; tim sebelumnya yang sudah memuat item ini.
function earlierTeam(b,owner,x){
 return owner==='main'?null:b.teams.slice(0,Number(owner)).find(t=>t.scope.skus.has(x.sku)||byCat(t.scope,x))||null;
}
function findState(b,owner,scope,x){
 if(scope.skus.has(x.sku))return{on:true,can:true,note:'Dipilih'};
 if(byCat(scope,x))return{on:true,can:false,note:'Ikut kategori'};
 const t=earlierTeam(b,owner,x);if(t)return{on:false,can:false,note:'Sudah di '+(t.name||'tim lain')};
 if(x.jd?.length)return{on:false,can:true,jd:true,note:'Sudah di '+x.jd.map(i=>jdNm(b,i)).slice(0,2).join(', ')+(x.jd.length>2?` +${n(x.jd.length-2)}`:'')};
 if(!grandFree(b)&&!x.eligible)return{on:false,can:false,note:'Terkunci'};
 const so=!grandFree(b)&&(x.so||[]).find(o=>o.type==='PARTIAL'&&o.id!==b.cycleId);
 if(so)return{on:false,can:false,note:'Sudah di '+nbSoName(so)};
 return{on:false,can:true,note:''};
}
function paintFinds(){
 const b=state.builder;if(!b?.catList)return;
 for(const el of $$('#builder [data-find-out]')){
  const owner=el.dataset.findOut,scope=ownerScope(b,owner);if(!scope)continue;
  const q=(scope.q||'').trim(),words=findWords(q);let shown=0;
  for(const blk of $$('#builder [data-blk]')){
   if(!blk.dataset.blk.startsWith(owner+'|'))continue;
   const cat=blk.dataset.blk.slice(owner.length+1).toUpperCase();
   blk.hidden=!words.every(w=>cat.includes(w));if(!blk.hidden)shown++;
  }
  const bar=$$('#builder [data-bar]').find(x=>x.dataset.bar===owner);if(bar)bar.hidden=!!q;
  const list=el.querySelector('.find-list'),top=list?.scrollTop||0;
  el.innerHTML=findOutHTML(b,owner,scope,q,shown)+findChipsHTML(owner,scope);
  const now=el.querySelector('.find-list');if(now)now.scrollTop=top;
 }
}
function findChipsHTML(owner,scope){
 const k=scope.skus.size;if(!k)return '';
 const o=escapeHTML(owner),list=[...scope.skus];
 return `<div class="find-picked"><div class="find-head"><b>${n(k)} item dipilih satuan</b><button type="button" class="link-btn muted-link" data-act="b-sku-clear" data-owner="${o}">Kosongkan</button></div><div class="sku-cloud">${list.slice(0,30).map(x=>`<span class="sku-chip mono">${escapeHTML(x)} <button type="button" class="chip-x" data-act="b-sku-del" data-owner="${o}" data-sku="${escapeHTML(x)}" title="Hapus" aria-label="Hapus ${escapeHTML(x)}">×</button></span>`).join('')}${k>30?`<span class="small muted">+${n(k-30)} lainnya</span>`:''}</div></div>`;
}
function findOutHTML(b,owner,scope,q,shown){
 if(!q)return '';
 const o=escapeHTML(owner),free=grandFree(b),catNote=`<div class="small muted">${shown?`${n(shown)} kategori cocok, tampil di bawah.`:'Tidak ada nama kategori yang cocok.'}</div>`;
 if(q.length<2)return catNote;
 const h=scope.hits;
 if(!h||h.q!==q)return catNote+'<div class="small muted">Mencari item…</div>';
 if(h.error)return catNote+`<div class="note warning small">Pencarian item gagal: ${escapeHTML(h.error)}</div>`;
 if(!h.total)return catNote+(shown?'':`<div class="note warning small nb-inv"><span><b>"${escapeHTML(q)}" tidak ada di inventory toko ini.</b> ${b.inv?.uploaded_at?`Inventory terakhir di-upload ${nbWhen(b.inv.uploaded_at)}. `:''}Bila barangnya sudah ada di Moka, Upload Inventory toko ini dulu.</span></div>`);
 const colors=(h.colors||[]).map(c=>{
  const set=scope.cats.get(c.category),on=scope.cats.has(c.category)&&(!set||set.has(c.color)),can=on||free||c.eligible>0;
  return `<button type="button" class="find-color ${on?'on':''}" data-act="b-find-color" data-owner="${o}" data-cat="${escapeHTML(c.category)}" data-color="${escapeHTML(c.color)}" aria-pressed="${on}" ${can?'':'disabled'}><i style="background:${colorHex(c.color)}"></i><span><b>${escapeHTML(c.color)}</b><small>${escapeHTML(c.category)} · ${n(free?c.count:c.eligible)} item${can?'':' · terkunci'}</small></span>${on?'✓':'＋'}</button>`}).join('');
 const st=h.items.map(x=>findState(b,owner,scope,x)),add=st.filter(x=>x.can&&!x.on&&!x.jd).length;
 return catNote+(colors?`<div class="find-head"><b>Warna</b><span class="small muted">klik untuk memilih semua ukurannya</span></div><div class="find-colors">${colors}</div>`:'')+
  `<div class="find-head"><b>${n(h.total)} item</b>${h.total>h.items.length?`<span class="small muted">tampil ${n(h.items.length)} pertama, tambah kata untuk mempersempit</span>`:''}${add?`<button type="button" class="link-btn" data-act="b-find-all" data-owner="${o}">Pilih ${n(add)} yang tampil</button>`:''}</div>
  <div class="sku-list find-list">${h.items.map((x,i)=>`<label class="find-row ${st[i].can||st[i].on?'':'locked'}"><input type="checkbox" data-change="b-sku" data-owner="${o}" value="${escapeHTML(x.sku)}" ${st[i].on?'checked':''} ${st[i].can?'':'disabled'}/><span><b>${escapeHTML(x.name)}</b><small>${escapeHTML(String(x.category||'').trim()||'(Tanpa kategori)')}${x.ending===undefined?'':` · stok ${n(x.ending)}`}</small></span><em>${escapeHTML(st[i].note)}</em></label>`).join('')}</div>`;
}
async function findRun(owner){
 const b=state.builder,scope=b&&ownerScope(b,owner);if(!scope)return;
 const q=(scope.q||'').trim();if(q.length<2||scope.hits?.q===q&&!scope.hits.error)return;
 const store=b.store;let hits;
 if(luarOn(b)){scope.hits=luarCari(b,q);paintFinds();return}
 try{
  const d=await nb63Rpc('item_check',{p_store:store,p_search:q});
  if(d)hits={q,total:d.total,items:d.items,colors:d.colors};
  else{ // SQL 063 belum dijalankan: cari nama item saja lewat Cakupan Item
   const c=await rpc('sku_coverage',{p_store:store,p_filter:'ALL',p_search:q,p_offset:0,p_limit:FIND_MAX});
   hits={q,total:Number(c.total_filtered)||0,items:c.items||[]};
  }
 }catch(ex){hits={q,total:0,items:[],error:ex.message}}
 if(state.builder!==b||b.store!==store||(scope.q||'').trim()!==q)return; // ketikan sudah berubah
 scope.hits=hits;paintFinds();
}
document.addEventListener('input',e=>{
 const owner=e.target.dataset?.findQ;if(owner===undefined)return;
 const b=state.builder,scope=b&&ownerScope(b,owner);if(!scope)return;
 scope.q=e.target.value;paintFinds();clearTimeout(b.findTimer);b.findTimer=setTimeout(()=>findRun(owner),300);
});
function skuChanged(){paintFinds();updateCatSummary();schedulePreview()}
CHG['b-sku']=el=>{const b=state.builder,scope=b&&ownerScope(b,el.dataset.owner);if(!scope)return;el.checked?scope.skus.add(el.value):scope.skus.delete(el.value);skuChanged()};
ACT['b-sku-del']=async el=>{const b=state.builder,scope=b&&ownerScope(b,el.dataset.owner);if(!scope)return;scope.skus.delete(el.dataset.sku);skuChanged()};
ACT['b-sku-clear']=async el=>{const b=state.builder,scope=b&&ownerScope(b,el.dataset.owner);if(!scope)return;scope.skus.clear();skuChanged()};
ACT['b-find-all']=async el=>{
 const b=state.builder,owner=el.dataset.owner,scope=b&&ownerScope(b,owner);if(!scope?.hits)return;
 for(const x of scope.hits.items){const st=findState(b,owner,scope,x);if(st.can&&!st.on&&!st.jd)scope.skus.add(x.sku)}
 skuChanged();
};
ACT['b-find-color']=async el=>{
 const b=state.builder,{owner,cat,color}=el.dataset,scope=b&&ownerScope(b,owner);if(!scope)return;
 await ensureStats(b,[cat]);
 if(state.builder!==b||ownerScope(b,owner)!==scope||b.statsErrors?.has(cat))return;
 if(scope.cats.has(cat))materialize(b,scope,cat);else scope.cats.set(cat,new Set());
 const set=scope.cats.get(cat);
 if(set.has(color))set.delete(color);
 else if(eligibleColors(b,cat).includes(color))set.add(color);
 else toast('Warna ini masih terkunci di putaran Partial.',true);
 if(!set.size)scope.cats.delete(cat);
 redrawBlock(owner,cat);
};
CHG['b-team-name']=el=>{const b=state.builder;const t=b&&b.teams[Number(el.dataset.idx)];if(!t)return;t.name=el.value;schedulePreview()};
ACT['b-team-add']=async()=>{const b=state.builder;if(!b)return;b.teams.push({name:'POS '+(b.teams.length+1),scope:newScope()});await renderScope()};
ACT['b-team-del']=async el=>{const b=state.builder;if(!b)return;b.teams.splice(Number(el.dataset.idx),1);b.openCats=new Set([...b.openCats].filter(k=>k.startsWith('main|')));await renderScope()};

function schedulePreview(){const b=state.builder;if(!b)return;clearTimeout(b.timer);b.timer=setTimeout(jalanPreview,b.previewResult?650:250)}
/* v96: pratinjau tidak bertumpuk. Selama satu pemeriksaan berjalan, klik berikutnya menunggu dan hanya pilihan terakhir yang diperiksa.
   Pilihan yang sama dalam 1 menit tidak ditanyakan lagi. Saat tombol Create diklik, server tetap diperiksa ulang. */
async function jalanPreview(){
 const b=state.builder;if(!b)return;
 if(b.sedang){b.ulang=true;return}
 b.sedang=true;try{await updatePreview()}finally{b.sedang=false;if(b.ulang){b.ulang=false;schedulePreview()}}
}
async function hafal(b,k,f){
 const m=b.hafal??=new Map(),key=JSON.stringify(k),h=m.get(key);if(h&&Date.now()-h.at<60000)return h.d;
 const d=await f();if(d)m.set(key,{at:Date.now(),d});return d;
}
async function updatePreview(){
 const b=state.builder;if(!b||!$('#bPreview'))return;
 const seq=++b.previewSeq;
 const store=$('#bStore')?.value||b.store;
 const date=$('#bDate')?.value||'',start=$('#bStart')?.value||'',end=$('#bEnd')?.value||'';
 let info={count:0,sample:[]},teamRes=null,err='';
 const luar=luarOn(b)&&store===b.store?luarIsi(b):null;
 try{
  if(luar){info={count:luar.skus.length,sample:[]};if(luar.teams)teamRes={count:luar.skus.length,teams:luar.teams.map(t=>({name:t.name,count:t.skus.length}))}}
  else if(b.scopeMode==='TEAMS'){
   const t=teamsPayload(b);teamRes=await hafal(b,['T',store,grandFree(b),t],()=>scopeCheck(b,store,null,t));
   info={count:teamRes.count,sample:[]};
  }else if(b.scopeMode==='SCOPE'){
   const a=ruleOf(b.scope,b.stats,b);info=await hafal(b,['S',store,b.type,grandFree(b),a],()=>scopeCheck(b,store,a,null));
  }else if(b.type==='GRAND'){
   const g=await hafal(b,['G',store,date],()=>g51Rpc('grand_preview',{p_store:store,p_date:date||null,p_cycle:b.cycleId}));
   if(g){b.grand=g;info={count:g.total,sample:[]}}
   else{b.grand=null;info=await rpc('scope_preview',{p_store:store,p_type:b.type,p_rule:autoPendingRule(b)});err='SQL 051/052 belum dijalankan: Grand SO masih memakai sisa putaran. Jalankan 202612190052_toko_grand_bersih_pos.sql.'}
  }else{
   const a=autoPendingRule(b);info=await hafal(b,['P',store,b.type,a],()=>rpc('scope_preview',{p_store:store,p_type:b.type,p_rule:a}));
  }
 }catch(ex){err=ex.message}
 const gAll=!luar&&b.scopeMode==='ALL'&&b.type==='GRAND'&&b.grand;
 if(state.builder!==b||seq!==b.previewSeq||!$('#bPreview'))return;
 b.left=null;clearTimeout(b.sisaT);
 if(luar){if(luar.sisa.length&&luar.skus.length)b.left={total:luar.sisa.length,items:luar.sisa.slice(0,200)}}
 else if(!err)b.sisaT=setTimeout(async()=>{ // v96: item yang tertinggal diperiksa setelah pilihan berhenti berubah
  const left=await hafal(b,['L',store,b.scopeMode,b.scopeMode==='TEAMS'?teamsPayload(b):ruleOf(b.scope,b.stats,b)],()=>nbLeft(b,info));
  if(state.builder!==b||seq!==b.previewSeq)return;b.left=left;const el=$('#bSisa');if(el)el.innerHTML=nbLeftHTML(b);
 },1200);
 b.previewResult={store,mode:b.scopeMode,count:Number(info.count)||0,error:err};
 if(teamRes){teamRes.teams.forEach((t,i)=>{const el=$('#tc'+i);if(el)el.textContent=`${n(t.count)} item`})}
 const desc=luar?`belum masuk jadwal mana pun${luar.dobel.length?`, termasuk ${n(luar.dobel.length)} yang juga ada di jadwal lain`:''}`:gAll?'Grand SO: semua item inventory':b.scopeMode==='ALL'?'Otomatis dari sisa putaran SO toko':b.scopeMode==='SCOPE'?`${n(b.scope.cats.size)} category • ${n(b.scope.skus.size)} item satuan`:`${n(b.teams.length)} tim/POS`;
 $('#bPreview').innerHTML=`<div class="prev">
   <div class="prev-stats"><div><small>Toko</small><b>${escapeHTML(labelStore(store))}</b></div><div><small>Jenis</small><b>${b.type==='GRAND'?'Grand SO':'Partial SO'}</b></div><div><small>Tanggal</small><b>${fmtDate(date)}</b></div><div><small>Jam</small><b>${start||'—'}${end?' – '+end:''}</b></div></div>
   ${nbInvHTML(b)}
   <div class="prev-big"><small>item yang di-SO</small><b>${n(info.count)}</b><span>${desc}</span></div>
   <div id="bSisa">${luar?nbLeftHTML(b):''}</div>
   ${gAll?grandPreviewHTML(b.grand):''}${b.type==='GRAND'&&!gAll&&!luar&&b.scopeMode!=='ALL'?'<div class="note info small">Grand SO: semua item yang cocok dengan pilihan ini masuk jadwal, tidak dibatasi putaran atau Partial SO. Barang yang di-upload sesudah disimpan ditambahkan lewat ＋ Barang baru.</div>':''}
   ${b.scopeMode==='TEAMS'&&teamRes?`<div class="team-summary">${teamRes.teams.map(t=>`<div><span>${escapeHTML(t.name)}</span><b>${n(t.count)} item</b></div>`).join('')}</div>`:''}
   ${err?`<div class="note warning">${escapeHTML(err)}</div>`:''}
   ${!err&&Number(info.count)===0?luar&&!b.isi.luar?'':grandFree(b)||luar?'<div class="note warning">Belum ada item yang dipilih. Centang minimal satu kategori.</div>':'<div class="note warning">Belum ada item yang bisa dijadwalkan dari pilihan ini. Periksa Cakupan Item, status riwayat, atau gunakan Lewati yang sah untuk item stok sistem 0 yang tidak ada fisiknya.</div>':''}
   ${info.sample?.length?`<div class="sku-cloud">${info.sample.map(s=>`<span class="sku-chip mono">${escapeHTML(s)}</span>`).join('')}${info.count>info.sample.length?`<span class="small muted">+${n(info.count-info.sample.length)} lainnya</span>`:''}</div>`:''}
   ${gAll||luar||grandFree(b)?'':`<div class="note info small"><b>Pilihan otomatis:</b> daftar item dibuat berdasarkan rasio terendah seluruh toko saat Preview/Create, dan diperiksa ulang saat Proses. Barang yang sudah lebih maju tidak dipilih sampai putaran sebelumnya selesai. Item yang dilewati dengan sah tetap dihitung untuk cakupan, bukan hitung fisik.</div>`}
   <div class="note info small">Stok sistem diambil saat SO dimulai (Proses). Jika inventory di-upload ulang, system ikut diperbarui sampai SO di-SUBMIT. Setelah SUBMIT, system dikunci dan hanya bisa diubah SPV/Admin di menu Validasi.</div>
 </div>`;
}
ACT['b-save']=async()=>{
 const b=state.builder;if(!b)return;
 const store=$('#bStore').value,date=$('#bDate').value,start=$('#bStart').value||null,end=$('#bEnd').value||null,notes=$('#bNotes').value.trim();
 if(!date)throw Error('Tanggal jadwal wajib diisi.');
 let p_rule={},p_teams=[];
 const owners=b.scopeMode==='SCOPE'?[['main',b.scope]]:b.scopeMode==='TEAMS'?b.teams.map((t,i)=>[String(i),t.scope]):[];
 for(const [owner,sc] of owners){
  for(const [cat,set] of sc.cats){
   const list=b.stats.get(cat)||[];
   if(b.statsErrors?.has(cat))throw Error(`Data category ${cat} gagal dimuat. Tutup dan buka ulang category.`);
   if(set&&set.size===0)throw Error(`Category ${cat} belum punya warna yang dipilih. Pilih minimal satu warna atau hapus category.`);
   const ok=new Set(eligibleColors(b,cat));
   if(set&&[...set].some(color=>!ok.has(color)))throw Error(`Category ${cat} masih memuat warna terkunci. Perbarui pilihan sebelum menyimpan.`);
  }
 }
 if(b.scopeMode==='ALL'&&b.type==='PARTIAL'){
  p_rule=autoPendingRule(b);
  if(!p_rule.categories.length&&!p_rule.skus.length)throw Error('Inventory belum memiliki kategori untuk Partial otomatis. Pilih Category & Warna atau gunakan Grand SO.');
 }
 if(b.scopeMode==='SCOPE'){
  const r=ruleOf(b.scope,b.stats,b);
  if(isEmptyRule(r))throw Error(b.type==='PARTIAL'?'Pilih minimal satu category, warna, atau item untuk Partial SO.':'Pilih category/warna, atau pilih Seluruh Item.');
  p_rule=r;
 }else if(b.scopeMode==='TEAMS'){
  if(!b.teams.length)throw Error('Tambahkan minimal satu tim/POS.');
  p_teams=teamsPayload(b);
 }
 const ptTeams=b.pt?ptPayload(b.pt):null; // v58: periksa nama tim/PIC sebelum jadwal dibuat
 // Periksa scope pada database SAAT tombol Create diklik, bukan mengandalkan
 // preview asynchronous yang bisa ketinggalan pilihan terakhir.
 let ptErr='',dilewati='',hasil=0;
 const statusEl=$('#bSaveStatus');if(statusEl)statusEl.textContent='Memeriksa item...';
 try{
  const luar=luarOn(b)&&store===b.store?luarIsi(b):null;
  const gAll=!luar&&b.scopeMode==='ALL'&&b.type==='GRAND';
  const gScope=!gAll&&grandFree(b); // v59
  const g=gAll?await g51Rpc('grand_preview',{p_store:store,p_date:date,p_cycle:b.cycleId}):null;
  const p=luar?{count:luar.skus.length}:g?{count:g.total}:b.scopeMode==='TEAMS'
    ?await scopeCheck(b,store,null,p_teams)
    :await scopeCheck(b,store,b.scopeMode==='ALL'?autoPendingRule(b):p_rule,null);
  const count=Number(p?.count)||0;
  const gMsg=g?`\n\nSemua item: ${n(g.total)} (semua diisi toko, tanpa kaitan Partial SO)`:'';
  if(luar){if(start&&end&&end<=start)throw Error('Jam selesai harus setelah jam mulai.');const k=luar.teams?.filter(t=>!t.skus.length).map(t=>t.name);if(k?.length)throw Error(`Tim ${k.join(', ')} belum memiliki item.`)}
  if(count<1)throw Error(gScope?'Jadwal belum dibuat: tidak ada item pada pilihan ini. Pilih warna/item lain.':'Jadwal belum dibuat: 0 item bisa di-SO pada pilihan ini. Buka Cakupan Item untuk memeriksa penguncian atau pilih warna/item lain.');
  let ingat='';
  if(luar){if(luar.dobel.length)ingat=`\n\n${n(luar.dobel.length)} SKU juga ada di jadwal lain. Hitungannya dijumlahkan, jadi pastikan setiap pos menghitung area yang berbeda.`}
  else if(b.type==='GRAND'){
   ingat=await grandIngatDobel(b,store,date,p_rule,p_teams);
  }
  if(b.mode!=='create'&&ingat&&!confirm(`Simpan perubahan jadwal?${ingat}`)){if(statusEl)statusEl.textContent='Perubahan belum disimpan.';return}
  if(b.mode==='create'){
   if(!confirm(`Buat jadwal ${b.type==='GRAND'?'Grand':'Partial'} SO untuk ${labelStore(store)} pada ${date} dengan ${n(count)} item?${gMsg}${ingat}${ptLocked(ptTeams)?`\n\nKunci kolom:\n${ptText(ptTeams,'\n')}`:''}`)){
    if(statusEl)statusEl.textContent='Pembuatan dibatalkan.';return;
   }
   if(statusEl)statusEl.textContent='Menyimpan jadwal ke database...';
   const out=luar?await rpc('jadwal_baru',{p_store:store,p_date:date,p_start:start,p_end:end,p_notes:notes,p_skus:luar.teams?[]:luar.skus,p_teams:luar.teams,p_dobel:luar.dobel})
    :gScope?await rpc('grand_schedule_save',{p_cycle:null,p_store:store,p_date:date,p_start:start,p_end:end,p_notes:notes,p_rule,p_teams})
    :await rpc('schedule_create',{p_store:store,p_type:b.type,p_date:date,p_start:start,p_end:end,p_notes:notes,p_rule,p_teams});
   if(!out?.cycle_id||!(Number(out.scope_count)>0))throw Error('Server belum mengonfirmasi nomor/jumlah item jadwal. Periksa daftar sebelum mengulangi Create agar tidak duplikat.');
   if(Number(out.dilewati))dilewati=` ${n(out.dilewati)} item dilewati karena baru saja masuk jadwal lain.`;
   hasil=Number(out.scope_count);
   await saveApprover(b,out.cycle_id);
   ptErr=await ptBuilderSave(b,out.cycle_id,ptTeams);
   state.sch.folders=state.sch.folders||{};
   state.sch.folders[store]=true;
   state.sch.store=store; // tampilkan toko tempat jadwal baru benar-benar tersimpan
   state.sch.justCreated={id:out.cycle_id,store,date};typeTabs().sch=b.type==='PARTIAL'?'PARTIAL':'GRAND';
  }else{
   if(gScope)await rpc('grand_schedule_save',{p_cycle:b.cycleId,p_store:store,p_date:date,p_start:start,p_end:end,p_notes:notes,p_rule,p_teams});
   else await rpc('schedule_update',{p_cycle:b.cycleId,p_type:b.type,p_date:date,p_start:start,p_end:end,p_notes:notes,p_rule,p_teams});
   await saveApprover(b,b.cycleId);
   ptErr=await ptBuilderSave(b,b.cycleId,ptTeams);
   state.sch.folders=state.sch.folders||{};state.sch.folders[store]=true;state.sch.store=store;
  }
  closeBuilder();
  // Respons Create yang sukses tidak boleh berubah menjadi "gagal menyimpan"
  // hanya karena permintaan daftar yang terpisah sedang mengalami gangguan.
  try{
   if(b.dari==='coverage'&&state.page==='coverage'){ // v104: dibuat dari Cakupan Item, jadi tetap di halaman itu
    await render();
    const no=assignNo(await listSO({store,open:true}).catch(()=>[])).find(r=>r.id===state.sch.justCreated?.id)?.no||'Jadwal baru';
    nbModal('luarOk','Jadwal dibuat',escapeHTML(labelStore(store)),`<div class="note success"><b>${escapeHTML(no)}</b> berisi ${n(hasil||count)} item.${dilewati} Klik Proses di SO Schedule untuk mulai menghitung.</div>${ptErr?`<div class="note warning">Kunci kolom gagal disimpan: ${escapeHTML(ptErr)} Buka Edit pada jadwal ini untuk mengulang.</div>`:''}`,`<button class="btn primary" data-act="luar-buka" data-store="${escapeHTML(store)}">Buka SO Schedule</button>`);
    return;
   }
   await showSchedule();
   if(ptErr)toast('Jadwal tersimpan, tetapi kunci kolom gagal disimpan: '+ptErr+' Buka Edit pada jadwal ini untuk mengulang.',true);
   else toast(b.mode==='create'?`Jadwal disimpan: ${n(hasil||count)} item. Lihat folder ${labelStore(store)}.${dilewati}`:'Jadwal diperbarui.');
  }catch(refreshErr){
   if(!refreshErr?.stale)toast('Jadwal berhasil tersimpan, tetapi daftar gagal dimuat. Klik Refresh, jangan tekan Create ulang.',true);
  }
 }catch(ex){
  if(statusEl?.isConnected)statusEl.textContent=netDown(ex)?'Internet terputus, jadi belum pasti jadwal tersimpan. Periksa daftar jadwal sebelum mencoba lagi.':'Belum tersimpan: '+errText(ex);
  throw ex;
 }
};

/* ---------- SO Counting: 4 posisi, total, status TALLY/SELISIH (system tidak ditampilkan). v72: alasan selisih diisi di Validasi SPV ---------- */
async function showCount(){
 const c=state.count,live=viewTicket();
 if(state.me.role==='store'){
  const [t]=await Promise.all([countTarget(),refreshDashboard(60000)]);live();
  if(!t)return countStart(current());
  if(t.status==='SCHEDULED')return countStart(schedArg(t));
  return loadCount(t.id);
 }
 if(c.open){
  const [t]=await Promise.all([countTarget(),refreshDashboard(60000)]);live();
  if(!t){c.open=false;return showCount()}
  if(t.status==='SCHEDULED')return countStart(schedArg(t));
  return loadCount(t.id);
 }
 return showCountList();
}
function current(){return state.dashboard.find(x=>x.code===state.store)||null}
const OPEN_ST=['SCHEDULED','COUNTING','RECOUNT','SUBMITTED'];
const CYC_LAB={SCHEDULED:'Terjadwal',COUNTING:'Counting',RECOUNT:'Recount',SUBMITTED:'Validasi SPV'};
async function countTarget(){
 const all=assignNo(await listSO({store:state.store,open:true}));
 const list=all.filter(r=>OPEN_ST.includes(r.status));
 state.count.cycles=list;
 let t=list.find(r=>r.id===state.count.cycle);
 if(!t)t=list.find(r=>['COUNTING','RECOUNT','SUBMITTED'].includes(r.status))||list[0]||null;
 state.count.cycle=t?t.id:null;
 return t;
}
function schedArg(t){return {...t,cycle_id:t.id,inventory_count:current()?.inventory_count}}
function cycleSwitchHTML(){
 const list=state.count.cycles||[];
 if(list.length<2)return '';
 const pill=r=>`<button class="cyc-pill ${r.id===state.count.cycle?'on':''}" data-act="cyc-pick" data-id="${escapeHTML(r.id)}"><b class="mono">${escapeHTML(r.no||'SO')}</b><span>${CYC_LAB[r.status]||escapeHTML(r.status)}</span></button>`;
 // v53: Grand dan Partial dikelompokkan terpisah
 const grp=(t,l)=>{const g=list.filter(r=>soTypeOf(r)===t);return g.length?`<div class="cyc-group ${t==='GRAND'?'grand':'partial'}"><span class="cyc-glabel">${l}</span>${g.map(pill).join('')}</div>`:''};
 return `<div class="cyc-switch grouped">${grp('GRAND','Grand SO')}${grp('PARTIAL','Partial SO')}</div>`;
}
ACT['cyc-pick']=async el=>{state.count.cycle=el.dataset.id;state.count.offset=0;state.count.search='';state.count.filter='ALL';state.count.team='';state.count.open=true;await render()};
function mountUpPanel(keep,s){
 const slot=$('#upSlot');if(!slot)return;
 if(keep)slot.replaceWith(keep);else slot.outerHTML=uploadPanelHTML(s);
}
function countStart(s){
 const back=state.me.role!=='store'?`<div class="crumb"><button class="btn ghost" data-act="count-back">← Daftar SO</button></div>`:'';
 const keepUp=$('#upPanel');
 $('#content').innerHTML=`${back}${cycleSwitchHTML()}<div id="upSlot"></div><div class="card stack"><div class="note info">${s?.status==='SCHEDULED'?`SO terjadwal${s.planned_date?' pada '+fmtDate(s.planned_date):''}. Klik Proses untuk memulai SO.`:'Belum ada SO untuk toko ini. Pastikan inventory sudah di-upload.'}</div>${s?.status==='SCHEDULED'||!s?.cycle_id?btn('▶ Proses / Mulai SO','start-so','primary'):''}</div>`;
 mountUpPanel(keepUp,s);
}
ACT['start-so']=async()=>{
 if(state.count.cycle){
  const result=await startScheduledSafely(state.count.cycle,state.store);
  if(!result.started){if(result.needsEdit){state.page='schedule';state.sch.store=state.store;await showSchedule();const r=state.sch.rows.find(x=>x.id===state.count.cycle);if(r)openBuilder(null,r)}return}
 }else{
  if(!confirm('Mulai SO sekarang? Stok sistem diambil dari inventory saat ini.'))return;
  await rpc('start',{p_store:state.store});toast('SO berhasil dimulai');
 }
 state.count.open=true;await refreshDashboard();await render();
};
ACT['count-back']=async()=>{state.count.open=false;state.count.search='';state.count.offset=0;await render()};
ACT['count-open']=async el=>{state.store=el.dataset.store;state.count.cycle=el.dataset.cycle||null;state.count.open=true;state.count.offset=0;state.count.search='';state.count.filter='ALL';state.count.team='';state.page='count';await render()};
async function showCountList(){
 const live=viewTicket();
 leaveCountChannel();
 const c=state.count;
 const all=assignNo(await listSO({open:true}));
 c.rows=all.filter(r=>['SCHEDULED','COUNTING','RECOUNT'].includes(r.status));
 c.sel=new Set([...c.sel].filter(id=>c.rows.some(r=>r.id===id)));
 live();$('#content').innerHTML=`<div class="card">
  ${typeTabsHTML('count',c.rows)}
  <div class="toolbar"><input id="cListSearch" class="input grow" placeholder="Cari SO Number / Store" value="${escapeHTML(c.listQ)}"/>${rstHTML('count')}</div>
  <div class="bulkbar"><button class="btn outline" data-act="c-all">Pilih Semua</button><button class="btn outline" data-act="c-none">Kosongkan</button>${canManage()?'<button class="btn danger" data-act="c-bulk-del">Hapus Dipilih</button>':''}<span class="muted small" id="cSelCount"></span></div>
  <div id="cBody"></div>
 </div>`;
 drawCountRows();
}
function countActions(r){
 const a=[];
 if(r.status==='SCHEDULED'){a.push(btn('▶ Proses','sch-start','primary',{store:r.store_code,id:r.id}));a.push(btn('Hapus','sch-del','danger',{id:r.id}))}
 else{a.push(btn('Lanjut Counting','count-open','primary',{store:r.store_code,cycle:r.id}));if(canManage())a.push(btn('Hapus','sch-del','danger',{id:r.id}))}
 return a.join('');
}
function cntListRowHTML(r){const c=state.count;return `<tr><td><input type="checkbox" data-change="c-chk" value="${r.id}" ${c.sel.has(r.id)?'checked':''} ${canManage()?'':'disabled'}/></td><td><b class="mono">${escapeHTML(r.no)}</b></td><td>${escapeHTML(r.store_name)}</td><td>${fmtDate(soDate(r))}</td><td>${r.so_type==='PARTIAL'?'PARTIAL':'GRAND'}</td><td>${tahap(r.status)+chip(r.status)}</td><td class="num">${scopeCountCell(r)}</td><td class="actions">${countActions(r)}</td></tr>`}
function drawCountRows(){
 const c=state.count;const q=(c.listQ||'').trim().toLowerCase();
 const rows=byTypeTab('count',c.rows).filter(r=>!q||(r.no+' '+r.store_name).toLowerCase().includes(q));
 const body=$('#cBody');if(!body)return;
 body.innerHTML=monthFolders('count',rows,r=>mfKeyDate(soDate(r)),g=>`<div class="tablewrap"><table><thead><tr><th></th><th>SO Number</th><th>Store</th><th>Tanggal</th><th>Tipe</th><th>Status</th><th class="num">Item</th><th>Action</th></tr></thead><tbody>${g.map(cntListRowHTML).join('')}</tbody></table></div>`,g=>`${n(g.length)} SO`)||`<div class="empty">Tidak ada ${typeTabs().count==='GRAND'?'Grand':'Partial'} SO yang perlu dihitung.</div>`;
 const lbl=$('#cSelCount');if(lbl)lbl.textContent=`${c.sel.size} dipilih`;
}
CHG['c-chk']=el=>{const c=state.count;el.checked?c.sel.add(el.value):c.sel.delete(el.value);const lbl=$('#cSelCount');if(lbl)lbl.textContent=`${c.sel.size} dipilih`};
ACT['c-all']=async()=>{const q=(state.count.listQ||'').trim().toLowerCase();state.count.sel=new Set(byTypeTab('count',state.count.rows).filter(r=>!q||(r.no+' '+r.store_name).toLowerCase().includes(q)).map(r=>r.id));drawCountRows()};
ACT['c-none']=async()=>{state.count.sel=new Set();drawCountRows()};
ACT['c-bulk-del']=async()=>{
 const ids=[...state.count.sel];if(!ids.length)throw Error('Pilih SO terlebih dahulu.');
 if(!confirm(`Hapus ${ids.length} SO/jadwal terpilih? Tindakan ini tidak bisa dibatalkan.`))return;
 const out=await rpc('schedule_delete',{p_cycles:ids});toast(`${n(out.deleted)} SO dihapus`);
 state.count.sel=new Set();await render();
};
function uploadPanelHTML(s){
 return `<details class="card up-panel" id="upPanel" ${innerWidth>760&&!Number(s?.inventory_count)?'open':''}><summary><b>⬆ Upload Inventory</b><span class="muted small">Ganti inventory aktif toko. SO yang sudah SUBMITTED tidak ikut berubah.</span></summary>
  <div class="up-body">
   ${canManage()?`<select class="input select" data-change="up-store">${storeOptions(state.store,false)}</select>`:`<span class="chip blue"><i></i>${escapeHTML(labelStore(state.store))}</span>`}
   <label class="dropzone"><b>⬆ Pilih File CSV Inventory Summary</b><small>Name - Variant, Category, Ending. Pencocokan inventory menggunakan Nama Item. Kolom SKU di file tidak diperlukan. Cost dan Harga Retail opsional.</small><input type="file" id="fileInput" accept=".csv,text/csv" data-change="file-pick"/></label>
   <div id="fileInfo" class="small muted">Belum ada file dipilih.</div>
   <div id="retailPreview"></div>
   <div class="row">${btn('Upload & Ganti Inventory','do-upload','primary')}</div>
   <p class="footerhint">Inventory aktif sekarang: ${n(s?.inventory_count||0)} item. Maksimal 10.000 item per file.</p>
  </div></details>`;
}
async function loadCount(cid){
 const live=viewTicket();
 const s=current();
 const id=cid||state.count.cycle||s?.cycle_id;
 if(!id)return countStart(s);
 const sch=(state.count.cycles||[]).find(r=>r.id===id);
 if(sch?.status==='SCHEDULED')return countStart(schedArg(sch));
 const q=state.count;
 const grandSO=sch?.so_type==='GRAND';
 const ptReq=ptRpc('pos_team_get',{p_cycle:id});ptReq.catch(()=>{});
 if(q.teamCid!==id){q.teamCid=id;let saved=null;try{saved=localStorage.getItem('tsiSO_team_'+id)}catch(e){}
  q.team=saved||q.team||'';
  // v58: PIC yang namanya sama dengan tim/POS item langsung melihat item timnya.
  q.filter='ALL';
  if(saved===null&&!q.team){q.pt=await ptReq;q.team=ptItemTeam(sch,ptPic(id))}}
 const [data,pt,marks]=await Promise.all([countPage(id,q,grandSO),ptReq,grandSO?g65Marks(id):{}]);
 if(isKTeam(q.team)&&!ptKTeams(pt,data.teams).some(t=>'K:'+t.name===q.team)){q.team='';q.offset=0;return loadCount(id)} // tim dihapus / dipindah
 q.data=data;q.pt=pt;q.marks=marks;countLastFetchedAt=Date.now();joinCountChannel(id);
 const edit=data.status==='COUNTING'||data.status==='RECOUNT';
 const keepUp=$('#upPanel');
 const back=state.me.role!=='store'?`<div class="crumb"><button class="btn ghost" data-act="count-back">← Daftar SO</button><span class="muted small">${escapeHTML(labelStore(state.store))}</span></div>`:'';
 const kTeams=ptKTeams(pt,data.teams),tview=teamView(q);
 const options=(tview?[['ALL','Semua Item'],['EMPTY','Belum diisi tim ini'],['PART','Sebagian kolom tim ini'],['DONE','Kolom tim ini lengkap'],['SELISIH','Status Selisih'],['TALLY','Status Tally']]:[['ALL','Semua Item'],...(grandSO&&g61State!==false?[['EMPTY','Belum diisi sama sekali']]:[]),['PENDING',grandSO?'Masih ada kolom kosong':'Belum Lengkap'],['DONE','Sudah Lengkap'],['SELISIH','Status Selisih'],['TALLY','Status Tally']]).map(([v,l])=>`<option value="${v}" ${v===q.filter?'selected':''}>${l}</option>`).join('');
 const teams=data.teams||[];
 const teamSel=teams.length||kTeams.length?`<select id="countTeam" class="input" data-change="count-team" title="Tim / POS perangkat ini (tersimpan di perangkat)"><option value="">Semua Tim / POS</option>${teams.map(t=>`<option value="${escapeHTML(t)}" ${t===q.team?'selected':''}>${escapeHTML(t)}</option>`).join('')}${kTeams.map(t=>`<option value="K:${escapeHTML(t.name)}" ${'K:'+t.name===q.team?'selected':''}>${escapeHTML(t.name)} · kolom ${escapeHTML(POS.filter(([k])=>t.pos.includes(k)).map(x=>x[1]).join(', '))}</option>`).join('')}</select>`:'';
 const locked=ptLocked(pt?.teams),pic=locked?ptPic(id):'';
 const mine=locked?'':myPos();
 const posSel=locked?'':edit?`<select id="countPos" class="input pos-select ${mine?'on':''}" data-change="count-pos" title="Posisi yang diisi perangkat ini. Kolom lain hanya dibaca sehingga tidak menimpa angka perangkat lain."><option value="">Posisi saya: Semua</option>${POS.map(([k,l])=>`<option value="${k}" ${k===mine?'selected':''}>Posisi saya: ${l}</option>`).join('')}</select>`:'';
 const grand=data.so_type==='GRAND'||sch?.so_type==='GRAND';
 live();$('#content').innerHTML=`${back}${cycleSwitchHTML()}<div id="upSlot"></div><div id="g51Banner"></div>${ptPanelHTML(id,pt,edit,data,marks)}<div class="card">
  <div class="card-head"><div class="row"><h3>SO Berjalan</h3>${chip(data.status)}</div>${edit?`<div class="row"><span id="draftState" class="draft-state" role="status"></span>${g62State!==false?btn('◎ Cakupan & progres tim','gcov-open','outline',{id}):''}${data.status==='COUNTING'&&nb63State!==false?btn('＋ Barang baru','nb-open','outline',{id}):''}${btn('Submit Counting','count-submit','dark')}</div>`:''}</div>
  ${edit&&grand&&allTeamsDone([...teams.map(t=>'T:'+t),...kTeams.map(t=>'K:'+t.name)],marks)?notSubmittedHTML(''):''}
  ${edit&&grand&&g61State!==false?'<div class="note info small"><b>Isi yang ada barangnya saja.</b> Tidak perlu mengetik 0. Kolom yang kosong dihitung 0 saat Submit.</div>':''}
  <div class="toolbar"><input id="countSearch" class="input grow" placeholder="Cari nama produk" value="${escapeHTML(q.search)}"/>${posSel}${teamSel}<select id="countFilter" class="input" data-change="count-filter-chg">${options}</select>${btn('Cari','count-find','outline')}${'BarcodeDetector' in window?btn('📷 Scan','scan-count','outline'):''}${rstHTML('count')}</div>
  <div class="tablewrap"><table id="countTable" class="count-table ${grand?'':'ada-alasan'}"><colgroup><col class="c-item"/><col class="c-pos"/><col class="c-pos"/><col class="c-pos"/><col class="c-pos"/><col class="c-total"/><col class="c-status"/>${grand?'':'<col class="c-reason"/>'}</colgroup><thead><tr><th class="item-head">Nama Item & Warna</th>${POS.map(([k,l])=>`<th class="num ${(locked?ptMine(k,pic):mine===k)?'pos-mine':''}">${l}${locked&&ptOwners(k).length?`<small class="pt-owner">🔒 ${escapeHTML(ptOwners(k).join(', '))}</small>`:''}</th>`).join('')}<th class="num">Total</th><th>Status</th>${grand?'':'<th>Reason</th>'}</tr></thead><tbody>${data.items.length?data.items.map(x=>countRowHTML(x,edit)).join(''):'<tr><td colspan="8" class="empty">Tidak ada item</td></tr>'}</tbody></table></div>
  <div class="pager"><span class="small muted">${n(data.total_filtered?q.offset+1:0)}–${n(Math.min(q.offset+50,data.total_filtered))} dari ${n(data.total_filtered)} item</span><div class="row">${btn('← Sebelumnya','count-prev','outline')}${btn('Berikutnya →','count-next','outline')}</div></div>
  <div class="footerhint">Input tersimpan otomatis per kolom: hanya angka yang diketik di perangkat ini yang dikirim, jadi beberapa perangkat (POS) bisa menghitung bersamaan tanpa saling menimpa. ${locked?'Kolom terkunci sesuai pembagian tim/PIC di atas. Kolom tim lain hanya bisa dibaca.':mine?`Perangkat ini mengisi posisi <b>${escapeHTML(POS.find(([k])=>k===mine)[1])}</b>.`:'Pilih <b>Posisi saya</b> bila tiap perangkat menghitung satu posisi.'} Tekan Submit Counting untuk mengirim semua hasil ke validasi SPV. ${grand?'Alasan selisih diisi SPV saat validasi.':'Item selisih: pilih atau ketik penyebabnya di kolom <b>Reason</b>. Yang belum diisi harus dilengkapi SPV saat validasi.'}</div>
 </div>`;
 const slot=$('#upSlot');
 if(slot){if(keepUp)slot.replaceWith(keepUp);else slot.outerHTML=uploadPanelHTML(s)}
 if(edit){restoreCountDraft(data.cycle_id);paintDraft();setTimeout(()=>syncDrafts(),0)}
 renderPresence();
 if(grand)satuTandai('#countTable',data.cycle_id,data.items.map(x=>x.sku),()=>state.count.data===data&&state.page==='count');
 if(grand)state.count.repeat={};else decorateCountRepeat(data); // v61: selisih berulang hanya untuk Partial SO
}
function statusCell(status,reason){
 const warn=status==='SELISIH'&&!String(reason||'').trim();
 if(status==='TALLY')return chip('TALLY');
 if(status==='SELISIH')return chip('SELISIH')+(warn?'<small class="need-txt">wajib alasan</small>':'');
 return chip('BELUM','BELUM');
}
// Legacy RPC parameter p_sku holds normalized Item Name after migration 032.
/* ---------- v52: Counting per posisi — antar POS / perangkat tidak saling menimpa ----------
   - "Posisi saya" (per perangkat): hanya kolom posisi itu yang bisa diisi; kolom lain tampil
     sebagai angka dari perangkat lain (hanya baca).
   - Yang dikirim ke server hanya kolom yang BENAR-BENAR diketik di perangkat ini (save_pos),
     sehingga perangkat Display tidak menimpa angka Rak Utama dari perangkat lain.
   - Penyegaran berkala hanya mengambil nilai item yang tampil (1 permintaan kecil), tidak
     memuat ulang tabel, dan tidak menyentuh kolom yang sedang/baru diketik. */
const POS_KEY='tsiSO_pos';
const myPos=()=>{try{const v=localStorage.getItem(POS_KEY)||'';return POS.some(([k])=>k===v)?v:''}catch(e){return ''}};
const isGrandCount=()=>state.count.data?.so_type==='GRAND'||(state.count.cycles||[]).find(r=>r.id===state.count.data?.cycle_id)?.so_type==='GRAND';
const countStatus=st=>statusCell(st,'-');
// v103: kolom Reason hanya untuk Partial SO. Grand SO tetap tanpa kolom ini; alasannya diisi SPV saat validasi.
const reasonPerlu=(st,v)=>st==='SELISIH'&&!String(v||'').trim();
function paintReason(tr,status){const i=tr.querySelector('input.noteval:not([type="hidden"])');if(!i)return;tr.dataset.st=status||'';const p=reasonPerlu(status,i.value);i.classList.toggle('needs-reason',p);i.placeholder=p?'Kenapa selisih?':'Reason'}
document.addEventListener('input',e=>{if(e.target.matches?.('#countTable input.noteval')){const tr=e.target.closest('tr');paintReason(tr,tr.dataset.st)}});
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing&&e.target.matches?.('#countTable input.noteval')){e.preventDefault();e.target.blur()}});
function countRowHTML(x,edit){
 const locked=ptLocked(),pic=locked?ptPic(state.count.data?.cycle_id):'',old=locked?'':myPos();
 const partial=!isGrandCount(),perlu=reasonPerlu(x.status,x.reason);
 const isMine=k=>locked?ptMine(k,pic):old===k,allow=k=>locked?ptCan(k,pic):(!old||old===k);
 return `<tr data-sku="${escapeHTML(x.sku)}" data-st="${escapeHTML(x.status||'')}">
  <td class="nm"><div class="nm-sub">${nameBadge(x.name,x.category)}${x.team?`<span class="team-tag">${escapeHTML(x.team)}</span>`:''}</div>${partial?'':`<input type="hidden" class="noteval" value="${escapeHTML(x.reason||'')}"/>`}</td>
  ${POS.map(([k,l])=>{const ok=allow(k),can=edit&&ok;return `<td class="${isMine(k)?'pos-mine':ok?'':'pos-other'}"><div class="pos-wrap"><input class="input count-num pos" data-change="count-row" data-pos="${k}" type="number" min="0" step="1" inputmode="numeric" aria-label="${l}" ${can?'':'disabled'} ${ok?'':`title="${escapeHTML(locked?'Dipegang '+ptOwners(k).join(', '):'Diisi perangkat '+l)}"`} value="${x[k]??''}"/>${can?`<button class="calc-btn" data-act="calc-open" data-label="${escapeHTML(l)}" title="Kalkulator ${l}">🧮</button>`:''}</div></td>`}).join('')}
  <td class="num total">${x.total==null?'—':n(x.total)}</td>
  <td class="st-cell">${countStatus(x.status)}</td>${partial?`<td class="rs-cell"><div class="rs-isi"><input class="input noteval ${perlu?'needs-reason':''}" data-change="count-row" maxlength="500" autocomplete="off" aria-label="Reason ${escapeHTML(x.name)}" placeholder="${perlu?'Kenapa selisih?':'Reason'}" title="${escapeHTML(x.reason||'')}" ${edit?'':'disabled'} value="${escapeHTML(x.reason||'')}"/>${reasonBtn(!edit)}</div></td>`:''}</tr>`;
}
CHG['count-team']=async el=>{const q=state.count;q.team=el.value;q.offset=0;try{localStorage.setItem('tsiSO_team_'+(q.data?.cycle_id||''),el.value)}catch(e){}await loadCount()};
CHG['count-filter-chg']=async el=>{const q=state.count;q.filter=el.value;q.offset=0;await loadCount()};
CHG['count-pos']=async el=>{
 if(countHasDirty()){await flushCountDirty()}
 try{localStorage.setItem(POS_KEY,el.value)}catch(e){}
 toast(el.value?`Perangkat ini mengisi posisi ${POS.find(([k])=>k===el.value)?.[1]}. Kolom lain hanya dibaca.`:'Perangkat ini mengisi semua posisi.');
 await loadCount();
};
function readCountDraft(cid){try{return JSON.parse(localStorage.getItem('tsiSO_draft_'+cid)||'{}')}catch(e){return{}}}
function writeCountDraft(cid,d){try{localStorage.setItem('tsiSO_draft_'+cid,JSON.stringify(d))}catch(e){}}
function clearCountDraft(cid,skus){try{const d=readCountDraft(cid);(skus||[]).forEach(k=>delete d[k]);localStorage.setItem('tsiSO_draft_'+cid,JSON.stringify(d))}catch(e){}}
// v60: `_b` = angka server saat kolom mulai diketik, dipakai untuk mengenali angka yang sudah diubah perangkat lain.
const draftKeys=row=>COUNT_FIELDS.filter(k=>k in row);
function draftDrop(row,k){delete row[k];if(row._b)delete row._b[k]}
function draftPut(dr,sku,row){if(draftKeys(row).length)dr[sku]=row;else delete dr[sku]}
const draftPending=cid=>Object.values(readCountDraft(cid)).filter(row=>row&&draftKeys(row).length).length;
function sumRow(tr){const vals=POS.map(([k])=>tr.querySelector(`[data-pos="${k}"]`).value);return vals.every(v=>v!=='')?vals.reduce((a,v)=>a+Number(v),0):null}
const fieldKey=inp=>inp.dataset.pos||(inp.classList.contains('noteval')?'reason':'');
const fieldOf=(tr,k)=>k==='reason'?tr.querySelector('.noteval'):tr.querySelector(`[data-pos="${k}"]`);
const COUNT_FIELDS=[...POS.map(([k])=>k),'reason'];
// Draft lokal hanya menyimpan kolom yang diketik di perangkat ini.
function restoreCountDraft(cid){
 const dr=readCountDraft(cid);
 $$('#countTable tr[data-sku]').forEach(tr=>{const d=dr[tr.dataset.sku];if(!d)return;
  for(const k of COUNT_FIELDS){if(!(k in d))continue;const inp=fieldOf(tr,k);if(!inp||inp.disabled)continue;
   if(d[k]!==inp.value){
    if(inp.value!==''&&inp.value!==d._b?.[k]){tr.dataset.clash='1';tr.title=`Tersimpan di server: ${inp.value}. Angka perangkat ini belum dikirim karena berbeda.`}
    inp.value=d[k]??'';inp.dataset.dirty='1'}}
  const t=sumRow(tr);tr.querySelector('.total').textContent=t===null?'—':n(t);
 });
}
function countDraftSync(tr,inp){
 const d=state.count.data;if(!tr||!d||!(d.status==='COUNTING'||d.status==='RECOUNT'))return;
 const k=inp&&fieldKey(inp);
 if(k){delete tr.dataset.clash;tr.removeAttribute('title');const dr=readCountDraft(d.cycle_id);const row=dr[tr.dataset.sku]||{};if(!(k in row))(row._b??={})[k]=inp.dataset.srv??inp.defaultValue;inp.dataset.dirty='1';row[k]=inp.value;dr[tr.dataset.sku]=row;writeCountDraft(d.cycle_id,dr);paintDraft()}
 const t=sumRow(tr);tr.querySelector('.total').textContent=t===null?'—':n(t);
}
document.addEventListener('input',e=>{const tr=e.target.closest?.('#countTable tr[data-sku]');if(tr)countDraftSync(tr,e.target)});
// blankZero: kolom yang dikosongkan dianggap 0 (tidak perlu diketik manual).
function rowVals(tr,opts={}){
 const qty=k=>{const v=tr.querySelector(`[data-pos="${k}"]`).value;if(v==='')return opts.blankZero?0:null;if(!/^\d+$/.test(v))throw Error('Qty harus bilangan bulat >=0: '+tr.dataset.sku);return Number(v)};
 const row={sku:tr.dataset.sku,reason:tr.querySelector('.noteval').value.trim()};POS.forEach(([k])=>{row[k]=qty(k)});return row;
}
function paintRow(tr,status,total,reason){
 tr.querySelector('.total').textContent=total==null?'—':n(total);
 const sc=tr.querySelector('.st-cell');if(sc)sc.innerHTML=countStatus(status);
 paintReason(tr,status);
 setRepeatVisible(tr,status);
}
// Tulis nilai server ke kolom yang tidak sedang diketik dan tidak punya ketikan yang belum tersimpan.
function applyServerRow(tr,p){
 for(const k of COUNT_FIELDS){
  const inp=fieldOf(tr,k);if(!inp)continue;
  const v=k==='reason'?(p.reason||''):(p[k]??'');inp.dataset.srv=String(v);
  if(inp.dataset.dirty||document.activeElement===inp)continue;
  if(inp.value!==String(v))inp.value=String(v);
 }
 paintRow(tr,p.status,p.total,p.reason);
}
function countHasDirty(){return $$('#countTable [data-dirty]').length>0}
let savePosAvailable=true,combinedSaveAvailable=true;
const rpcMissing=(ex,fn)=>ex&&(ex.code==='PGRST202'||new RegExp('could not find the function|function .*'+fn+'.*does not exist','i').test(ex.message||''));
// Simpan 1 baris. v52: hanya kolom yang diketik (save_pos). Fallback ke alur v45/v44 bila SQL 052 belum ada.
async function saveRow(tr){
 const d=state.count.data;if(!d||!(d.status==='COUNTING'||d.status==='RECOUNT'))return;
 const sku=tr.dataset.sku;
 if(savePosAvailable){
  const sent={},payload={sku};
  for(const k of COUNT_FIELDS){const inp=fieldOf(tr,k);if(!inp||!inp.dataset.dirty)continue;
   const v=k==='reason'?inp.value.trim():inp.value;
   if(k!=='reason'&&v!==''&&!/^\d+$/.test(v))throw Error('Qty harus bilangan bulat >=0: '+sku);
   payload[k]=v;sent[k]=inp.value;}
  const locked=ptLocked(),pic=locked?ptPic(d.cycle_id):'';
  const fill=POS.some(([k])=>k in sent)&&(locked?!!pic:!myPos()); // hanya Reason yang diketik: kolom hitung tidak ikut menjadi 0
  if(!Object.keys(sent).length)return;
  tr.classList.add('row-saving');
  try{
   const st=locked?await rpc('save_pos_team',{p_cycle:d.cycle_id,p_row:payload,p_fill_zero:fill,p_pic:pic||null})
    :await rpc('save_pos',{p_cycle:d.cycle_id,p_row:payload,p_fill_zero:fill});
   // Lepas tanda "belum tersimpan" untuk kolom yang tidak diubah lagi selama request berjalan.
   const dr=readCountDraft(d.cycle_id),row=dr[sku]||{};
   for(const k of Object.keys(sent)){const inp=fieldOf(tr,k);if(inp&&inp.value===sent[k]){delete inp.dataset.dirty;draftDrop(row,k)}}
   draftPut(dr,sku,row);writeCountDraft(d.cycle_id,dr);
   applyServerRow(tr,st);
   broadcastRow(st);
   if(locked&&st.rev!==state.count.pt?.rev)ptStale=true;
   return;
  }catch(ex){
   if(locked&&/^KOLOM_TERKUNCI/.test(ex.message||''))return await ptRejected(tr,d,ex);
   if(!rpcMissing(ex,'save_pos'))throw ex;
   savePosAvailable=false;console.warn('RPC save_pos belum tersedia; memakai mekanisme simpan v45. Jalankan SQL 052.');
  }finally{tr.classList.remove('row-saving')}
 }
 const row=rowVals(tr,{blankZero:true});
 tr.classList.add('row-saving');
 try{
  const payload={sku:row.sku,display:row.display,reject:row.reject,rak_utama:row.rak_utama,rak_cadangan:row.rak_cadangan,reason:row.reason};
  let st;
  if(combinedSaveAvailable){
   try{st=await rpc('save_row_with_status',{p_cycle:d.cycle_id,p_row:payload})}
   catch(ex){if(!rpcMissing(ex,'save_row_with_status'))throw ex;combinedSaveAvailable=false}
  }
  if(!st){
   await rpc('save_counts',{p_cycle:d.cycle_id,p_rows:[payload]});
   st=await rpc('row_status',{p_cycle:d.cycle_id,p_sku:row.sku});
  }
  clearCountDraft(d.cycle_id,[row.sku]);
  tr.querySelectorAll('[data-dirty]').forEach(i=>delete i.dataset.dirty);
  POS.forEach(([k])=>{const inp=tr.querySelector(`[data-pos="${k}"]`);if(inp&&inp.value===''&&document.activeElement!==inp)inp.value='0'});
  paintRow(tr,st.status,st.total,row.reason);
  broadcastRow({...payload,status:st.status,total:st.total});
 }finally{tr.classList.remove('row-saving')}
}
/* ---------- Realtime SO Counting: perubahan dari perangkat lain tampil tanpa memuat ulang tabel ---------- */
let countCh=null,countChCid=null,countPoll=null,countRefreshPending=false,countLastFetchedAt=0,countRowsAvailable=true;
const isTypingCount=()=>{const a=document.activeElement;return !!(a&&a.closest&&a.closest('#countTable'))};
function joinCountChannel(cid){
 if(!cid||(countChCid===cid&&countCh))return;
 leaveCountChannel();
 countChCid=cid;
 try{
  countCh=sb.channel('so-count-'+cid,{config:{broadcast:{self:false}}})
   .on('broadcast',{event:'row'},({payload})=>applyRemoteRow(payload))
   .subscribe();
 }catch(e){countCh=null}
 // Broadcast tetap utama. Cadangan 45 detik: ambil nilai item yang tampil saja, hanya saat tab aktif.
 countPoll=setInterval(()=>{
  if(state.page!=='count'||document.visibilityState==='hidden'||countRefreshPending||serverSibuk())return;
  refreshCountRows();
 },45000);
}
function leaveCountChannel(){
 countRefreshPending=false;
 if(countPoll){clearInterval(countPoll);countPoll=null}
 if(countCh){try{sb.removeChannel(countCh)}catch(e){}countCh=null}
 countChCid=null;
}
async function refreshCountRows(){
 const d=state.count.data;if(!d||countRefreshPending)return;
 const trs=$$('#countTable tr[data-sku]');if(!trs.length)return;
 countRefreshPending=true;
 try{
  if(countRowsAvailable){
   try{
    const res=await callRpc('tsi_so_count_rows',{p_cycle:d.cycle_id,p_skus:trs.map(t=>t.dataset.sku)});
    if(res.error)throw res.error;
    countLastFetchedAt=Date.now();
    if(state.count.data!==d)return;
    if(res.data.status!==d.status){if(!isTypingCount()&&!countHasDirty())await loadCount();return}
    for(const p of res.data.rows||[]){const tr=trs.find(t=>t.dataset.sku===p.sku);if(tr&&tr.isConnected)applyServerRow(tr,p)}
    return;
   }catch(ex){if(!rpcMissing(ex,'count_rows'))return;countRowsAvailable=false}
  }
  if(!isTypingCount()&&!countHasDirty())await loadCount();
 }catch(e){}finally{countRefreshPending=false}
}
document.addEventListener('visibilitychange',()=>{
 if(document.visibilityState!=='visible'||state.page!=='count'||!countChCid)return;
 if(countRefreshPending||Date.now()-countLastFetchedAt<45000)return;
 refreshCountRows();
});
function applyRemoteRow(p){
 const tbl=$('#countTable');if(!tbl||!p?.sku)return;
 const tr=[...tbl.querySelectorAll('tr[data-sku]')].find(x=>x.dataset.sku===p.sku);if(!tr)return;
 applyServerRow(tr,p);
}
function broadcastRow(p){
 if(!countCh)return;
 countCh.send({type:'broadcast',event:'row',payload:{sku:p.sku,display:p.display,reject:p.reject,rak_utama:p.rak_utama,rak_cadangan:p.rak_cadangan,reason:p.reason,status:p.status,total:p.total}}).catch(()=>{});
}
// Simpan per baris berurutan: respons server tidak saling mendahului, total tidak tertinggal.
let saveQ=Promise.resolve();
const saveRowQ=tr=>{const job=saveQ.then(()=>saveRow(tr));saveQ=job.catch(()=>{});return job};
CHG['count-row']=async el=>{const tr=el.closest('tr[data-sku]');if(!tr)return;
 try{await saveRowQ(tr)}
 catch(ex){if(ex.code||!/fetch|network|load failed/i.test(ex.message||''))throw ex;toast('Internet terputus. Angka aman di perangkat ini dan dikirim otomatis saat tersambung lagi.',true)}
 finally{paintDraft()}};
/* ---------- v60: draft hitungan dikirim otomatis ----------
   Setiap ketikan langsung tersimpan di perangkat. Bila pengiriman gagal (internet putus, pindah halaman,
   aplikasi tertutup), sisanya dikirim ulang sendiri: saat halaman Counting dibuka, saat online lagi,
   tiap 15 detik, saat aplikasi disembunyikan, dan sebelum Submit. */
const countEditable=d=>!!d&&(d.status==='COUNTING'||d.status==='RECOUNT');
function paintDraft(){
 const el=$('#draftState'),d=state.count.data;if(!el||!countEditable(d))return;
 const k=draftPending(d.cycle_id);
 el.className='draft-state '+(k?'wait':'ok');
 el.textContent=k?`⏳ ${n(k)} item belum terkirim, aman di perangkat ini`:'✓ Semua hitungan tersimpan';
}
let draftBusy=null;
const syncDrafts=opt=>draftBusy||(draftBusy=syncDraftsRun(opt||{}).finally(()=>{draftBusy=null;paintDraft()}));
async function syncDraftsRun({all=false}){
 const d=state.count.data;if(state.page!=='count'||!countEditable(d)||!draftPending(d.cycle_id))return [];
 const cid=d.cycle_id,shown=new Map($$('#countTable tr[data-sku]').map(tr=>[tr.dataset.sku,tr]));
 try{
  for(const tr of shown.values()){
   if(!tr.querySelector('[data-dirty]')||tr.dataset.clash||(!all&&document.activeElement?.dataset.dirty&&tr.contains(document.activeElement)))continue;
   try{await saveRowQ(tr)}catch(ex){if(!/bilangan bulat/.test(ex.message||''))throw ex}
  }
  if(!savePosAvailable||!countRowsAvailable)return [];
  return await syncHiddenDrafts(cid,sku=>shown.has(sku)&&shown.get(sku).querySelector('[data-dirty]'));
 }catch(ex){return []} // tetap di draft, dicoba lagi pada putaran berikutnya
}
// Draft item yang tidak sedang tampil. Angka yang sudah diubah perangkat lain tidak ditimpa: dikembalikan sebagai bentrok.
async function syncHiddenDrafts(cid,skip,force=false){
 const skus=Object.keys(readCountDraft(cid)).filter(sku=>!skip(sku)),clash=[];
 for(let i=0;i<skus.length;i+=100){
  const part=skus.slice(i,i+100),res=await rpc('count_rows',{p_cycle:cid,p_skus:part});
  if(!countEditable(res))return clash;
  const rows=new Map((res.rows||[]).map(x=>[x.sku,x]));
  for(const sku of part){
   const job=saveQ.then(()=>sendDraft(cid,sku,rows.get(sku),force));saveQ=job.catch(()=>{});
   if(await job)clash.push(sku);
  }
 }
 return clash;
}
async function sendDraft(cid,sku,srv,force){
 const dr=readCountDraft(cid),row=dr[sku];if(!row)return false;
 // Hapus dari draft hanya bila nilainya belum diketik ulang selama permintaan berjalan.
 const tr=[...$$('#countTable tr[data-sku]')].find(x=>x.dataset.sku===sku);
 const done=k=>{const now=readCountDraft(cid),cur=now[sku];if(!cur||cur[k]!==row[k])return;draftDrop(cur,k);draftPut(now,sku,cur);writeCountDraft(cid,now);
  const inp=tr&&fieldOf(tr,k);if(inp&&inp.value===row[k])delete inp.dataset.dirty};
 if(!srv){delete dr[sku];writeCountDraft(cid,dr);return false} // item sudah tidak ada di SO ini
 const payload={sku};let clash=false;
 for(const k of draftKeys(row)){
  const v=k==='reason'?String(row[k]??'').trim():String(row[k]??''),at=String(srv[k]??'');
  if(v===at){done(k);continue}
  if(k!=='reason'&&v!==''&&!/^\d+$/.test(v)){clash=true;continue}
  if(!force&&at!==''&&at!==row._b?.[k]){clash=true;continue}
  payload[k]=v;
 }
 if(Object.keys(payload).length>1){
  const locked=ptLocked(),pic=locked?ptPic(cid):'',fill=POS.some(([k])=>k in payload)&&(locked?!!pic:!myPos());
  let st;
  try{st=locked?await rpc('save_pos_team',{p_cycle:cid,p_row:payload,p_fill_zero:fill,p_pic:pic||null}):await rpc('save_pos',{p_cycle:cid,p_row:payload,p_fill_zero:fill})}
  catch(ex){
   if(!/^KOLOM_TERKUNCI/.test(ex.message||''))throw ex;
   const lost=POS.filter(([k])=>k in payload&&!ptCan(k,pic));if(!lost.length)throw ex;
   toast(`Tidak tersimpan: ${sku}, ${lost.map(([k,l])=>`${l} = ${payload[k]||'kosong'}`).join(', ')}. Kolom itu sudah dipegang tim lain.`,true);
   lost.forEach(([k])=>done(k));return clash;
  }
  for(const k of Object.keys(payload))if(k!=='sku')done(k);
  if(tr&&!tr.querySelector('[data-dirty]')){delete tr.dataset.clash;tr.removeAttribute('title')}
  applyRemoteRow(st);broadcastRow(st);
 }
 return clash;
}
setInterval(()=>{if(navigator.onLine!==false&&document.visibilityState==='visible')syncDrafts()},15000);
window.addEventListener('online',()=>syncDrafts());
document.addEventListener('visibilitychange',()=>{syncDrafts({all:document.visibilityState==='hidden'})});
window.addEventListener('pagehide',()=>{syncDrafts({all:true})});
// Kirim semua ketikan yang belum tersimpan (hanya kolom yang diketik di perangkat ini).
async function flushCountDirty(){
 const rows=[...new Set($$('#countTable [data-dirty]').map(i=>i.closest('tr[data-sku]')).filter(tr=>tr&&!tr.dataset.clash))];
 for(const tr of rows)await saveRowQ(tr);
 return rows.length;
}
async function saveCountPage(){
 if(savePosAvailable)return flushCountDirty();
 const d=state.count.data;
 // Alur lama (SQL 052 belum ada): baris yang diisi dikirim utuh, kolom kosong dianggap 0.
 const rows=$$('#countTable tr[data-sku]').filter(tr=>POS.some(([k])=>tr.querySelector(`[data-pos="${k}"]`).value!=='')||tr.querySelector('.noteval').value.trim()!=='').map(tr=>rowVals(tr,{blankZero:true}));
 if(!rows.length)return 0;
 await rpc('save_counts',{p_cycle:d.cycle_id,p_rows:rows.map(v=>({sku:v.sku,display:v.display,reject:v.reject,rak_utama:v.rak_utama,rak_cadangan:v.rak_cadangan,reason:v.reason}))});
 clearCountDraft(d.cycle_id,rows.map(v=>v.sku));return rows.length;
}
/* v71: Submit yang ditolak tampil sebagai jendela yang tetap terbuka, bukan hanya pesan singkat.
   "Tandai selesai" per tim bukan Submit, jadi SO yang semua timnya selesai diberi pengingat. */
ACT['count-submit']=async()=>{
 $('#subFail')?.remove();
 try{await countSubmit()}
 catch(ex){
  const down=netDown(ex);
  nbModal('subFail',down?'Status Submit belum pasti':'SO BELUM ter-Submit',down?'Periksa status SO ini setelah internet kembali.':'SO ini belum masuk ke Validasi SPV.',`<div class="note warning"><b>${escapeHTML(down?'Koneksi terputus saat mengirim Submit.':ex.message)}</b></div><p class="small">${down?'Buka lagi SO ini. Bila statusnya masih Counting, tekan Submit Counting lagi.':'Angka yang sudah diisi tetap tersimpan. Selesaikan penyebab di atas, lalu tekan Submit Counting lagi.'}</p>`);
 }
};
const allTeamsDone=(keys,marks)=>keys.length>0&&keys.every(k=>marks?.[k]?.valid);
const notSubmittedHTML=b=>`<div class="note warning not-sub" role="status"><span><b>Semua tim sudah selesai, tetapi SO ini BELUM di-Submit.</b> SO baru masuk ke Validasi SPV setelah tombol Submit Counting ${b?"":"di atas "}ditekan.</span>${b}</div>`;
const SQL72='Submit tanpa alasan belum aktif di server. Admin perlu menjalankan SQL 202612290072_alasan_di_validasi.sql di Supabase, lalu Submit lagi.';
// Jumlah item selisih Partial yang Reason-nya masih kosong. Bila gagal dibaca, Submit tetap berjalan.
async function reasonKosong(cid){
 try{let k=0;for(let o=0;o<1000;o+=50){const d=await rpc('count_page',{p_cycle:cid,p_offset:o,p_limit:50,p_search:'',p_filter:'SELISIH'});k+=(d.items||[]).filter(x=>!String(x.reason||'').trim()).length;if(o+50>=Number(d.total_filtered))break}return k}
 catch(ex){console.warn('Reason kosong:',ex);return 0}
}
async function countSubmit(){
 await saveCountPage();const cid=state.count.data.cycle_id;
 // v60: hitungan dari halaman lain yang belum terkirim harus masuk dulu, tidak boleh hilang saat Submit.
 if(savePosAvailable&&countRowsAvailable&&draftPending(cid)){
  await draftBusy;const none=()=>false,clash=await syncHiddenDrafts(cid,none);
  if(clash.length){
   const names=clash.slice(0,5).join('\n• ')+(clash.length>5?`\n• dan ${n(clash.length-5)} item lain`:'');
   if(!confirm(`${n(clash.length)} item punya angka di perangkat ini yang belum terkirim, dan angkanya berbeda dengan yang sudah tersimpan:\n• ${names}\n\nOK = pakai angka dari perangkat ini.\nBatal = periksa dulu.`))return;
   await syncHiddenDrafts(cid,none,true);
  }
  paintDraft();
  if(draftPending(cid))throw Error(`${n(draftPending(cid))} item belum terkirim. Periksa angkanya (harus bilangan bulat), lalu Submit lagi.`);
 }
 if(isGrandCount()&&await g61Submit(cid))return;
 const [all,pend]=await Promise.all([rpc('count_page',{p_cycle:cid,p_offset:0,p_limit:1,p_search:'',p_filter:'ALL'}),rpc('count_page',{p_cycle:cid,p_offset:0,p_limit:1,p_search:'',p_filter:'PENDING'})]);
 const total=all.total_filtered,pending=pend.total_filtered;
 if(pending>0){const miss=await ptMissing(cid);throw Error(`${n(pending)} item belum lengkap. ${miss?'Belum terisi: '+miss+'.':'Isi keempat posisi semua item sebelum submit.'}${isGrandCount()?' Agar kolom kosong otomatis dihitung 0, Admin perlu menjalankan SQL 061.':''}`)}
 const kosong=isGrandCount()?0:await reasonKosong(cid);
 if(!confirm(`Ringkasan counting:\n• Total Item: ${n(total)}\n• Lengkap: ${n(total)}\n${isGrandCount()?'\nAlasan selisih diisi SPV saat validasi.':kosong?`• Selisih tanpa Reason: ${n(kosong)}\n\nSebaiknya isi Reason dulu (filter Status Selisih). Bila dilanjutkan, SPV yang harus mengisinya saat validasi.`:''} Setelah submit, counting dikunci. Lanjutkan?`))return;
 try{await rpc('submit_free',{p_cycle:cid})}
 catch(ex){if(!rpcMissing(ex,'submit_free'))throw ex;state.online=true;
  try{await rpc('submit',{p_cycle:cid})}catch(e){throw /alasan/i.test(e.message)?Error(SQL72):e}}
 await countSubmitted(cid);
};
async function countSubmitted(cid){
 clearCountDraft(cid,Object.keys(readCountDraft(cid)));
 toast('Counting SUBMITTED. Menunggu validasi SPV.');
 state.count.open=false;
 await refreshDashboard();await render();
}
/* ---------- v61: Grand SO — kolom kosong dihitung 0 saat Submit ----------
   Partial SO tidak memakai bagian ini. Tanpa SQL 061, Grand kembali ke aturan lama (wajib lengkap). */
let g61State=null; // null = belum diketahui, false = SQL 061 belum ada
const G61_FILTERS=new Set(['EMPTY','NEED']);
async function g61Rpc(name,args){
 try{const d=await rpc(name,args);g61State=true;return d}
 catch(ex){if(!rpcMissing(ex,name))throw ex;g61State=false;state.online=true;return null}
}
/* v65: tim yang hanya memegang kolom (misalnya POS 3 = Display) juga bisa dipilih di filter.
   Nilainya 'K:nama'. Itemnya semua item SO; "Belum diisi" hanya melihat kolom milik tim itu. */
const isKTeam=t=>String(t||'').startsWith('K:');
const ptKTeams=(pt,itemTeams=[])=>(pt?.teams||[]).filter(t=>t.pos?.length&&!(itemTeams||[]).some(x=>ptSame(x,t.name)));
const teamView=q=>!!q.team&&g62State!==false&&(isKTeam(q.team)||ptLocked(q.pt?.teams));
async function countPage(id,q,grand){
 if(teamView(q)){
  if(q.filter==='PENDING')q.filter='EMPTY';
  if(['EMPTY','PART','DONE','NEED'].includes(q.filter)){
   const d=await g62Rpc({p_cycle:id,p_team:isKTeam(q.team)?q.team:'T:'+q.team,p_filter:q.filter,p_search:q.search,p_offset:q.offset,p_limit:50});
   if(d)return {...d,teams:d.teams.filter(t=>t.kind==='ITEM'&&t.name).map(t=>t.name)};
   q.filter='ALL';
  }
 }else{
  if(q.filter==='PART')q.filter='PENDING';
  if(!grand&&q.filter==='EMPTY')q.filter='PENDING';
  if(!grand&&q.filter==='NEED')q.filter='ALL';
  if(G61_FILTERS.has(q.filter)&&!isKTeam(q.team))return g61CountPage(id,q);
 }
 return rpc('count_page',{p_cycle:id,p_offset:q.offset,p_limit:50,p_search:q.search,p_filter:q.filter,p_team:isKTeam(q.team)?null:q.team||null});
}
/* v65: tanda tim selesai (Grand). Kolom kosong milik tim itu berarti tidak ada barangnya; angkanya tidak diubah. */
let g65State=null; // false = SQL 065 belum dijalankan
async function g65Rpc(name,args){
 if(g65State===false)return null;
 try{const d=await rpc(name,args);g65State=true;return d}
 catch(ex){if(!rpcMissing(ex,name))throw ex;g65State=false;state.online=true;return null}
}
const g65Marks=async id=>(await g65Rpc('team_marks',{p_cycle:id}).catch(()=>null))?.marks||{};
const markTime=m=>new Date(m.at).toLocaleString('id-ID',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
ACT['team-done']=async el=>{
 const {id,key,on}=el.dataset,name=key.slice(2)||'Tanpa tim',set=on==='1';
 if(set){
  if(countHasDirty())await flushCountDirty();
  const pend=draftPending(id);if(pend)throw Error(`${n(pend)} item di perangkat ini belum terkirim. Tunggu sampai "✓ Semua hitungan tersimpan", lalu tandai lagi.`);
  const k=Number(el.dataset.kosong)||0;
  if(!confirm(`Tandai ${name} selesai?\n\n${k?`${n(k)} kolom milik tim ini masih kosong. Kolom kosong berarti tidak ada barangnya dan dihitung 0 saat Submit.`:'Kolom yang kosong dihitung 0 saat Submit.'}\n\nAngka tetap bisa diubah, dan tanda ini bisa dibuka lagi.`))return;
 }
 const d=await g65Rpc('team_done',{p_cycle:id,p_key:key,p_on:set});
 if(!d)throw Error('Jalankan SQL 202612290065_tim_selesai.sql di Supabase, lalu Refresh.');
 toast(set?`${name} ditandai selesai.`:`${name} dibuka lagi.`);
 if(state.page==='coverage')await showGrandCov();else await loadCount();
};
const teamDoneBtn=(id,key,m,kosong)=>m?.valid?btn('Buka lagi','team-done','ghost sm',{id,key,on:0}):btn('✓ Tandai selesai','team-done','outline sm',{id,key,on:1,kosong:kosong||0});
function ptDoneHTML(cid,pt,data,marks){
 if(g65State===false||!isGrandCount())return '';
 const items=data.teams||[],keys=[...items.map(x=>['T:'+x,x,null]),...ptKTeams(pt,items).map(t=>['K:'+t.name,t.name,t.pos])];
 if(!keys.length)return '';
 const pic=ptPic(cid),g=pt.progress||{};
 return `<div class="pt-dones">${keys.map(([key,name,pos])=>{const m=marks[key],mine=!pic?state.me.role!=='store':ptSame(name,pic);
  return `<div class="pt-done ${m?.valid?'ok':''}"><span><b>${escapeHTML(name)}</b><small>${m?.valid?`✓ Selesai ${markTime(m)}${m.by?' · '+escapeHTML(m.by):''}`:m?'Ada perubahan sesudah ditandai, periksa lagi':'Belum ditandai selesai'}</small></span>${mine?teamDoneBtn(cid,key,m,pos?pos.reduce((a,k)=>a+(Number(g.total)||0)-(Number(g[k])||0),0):0):''}</div>`}).join('')}</div>`;
}
async function g61CountPage(id,q){
 const d=await g61Rpc('grand_coverage',{p_cycle:id,p_team:q.team?'T:'+q.team:'',p_filter:q.filter,p_search:q.search,p_offset:q.offset,p_limit:50});
 if(d)return {...d,teams:d.teams.filter(t=>t.kind==='ITEM'&&t.name).map(t=>t.name)};
 q.filter='ALL';return rpc('count_page',{p_cycle:id,p_offset:q.offset,p_limit:50,p_search:q.search,p_filter:'ALL',p_team:q.team||null});
}
// true = sudah ditangani di sini; false = SQL 061 belum ada, pakai alur lama.
async function g61Submit(cid){
 const [d,marks]=await Promise.all([g61Rpc('grand_coverage',{p_cycle:cid,p_limit:1}),g65Marks(cid)]);if(!d)return false;
 const late=d.teams.filter(t=>t.kosong>0&&!marks[t.key]?.valid),list=late.slice(0,8).map(t=>`   - ${t.name||'Tanpa tim'}: ${n(t.kosong)} dari ${n(t.total)} item`).join('\n')+(late.length>8?`\n   - dan ${n(late.length-8)} tim lain`:'');
 const q=state.count;
 if(!confirm(`Submit Grand SO?\n\n• Total item: ${n(d.total)}\n• Sudah diisi: ${n(d.total-d.kosong)}\n• Belum diisi sama sekali: ${n(d.kosong)}${d.kosong_stok?` (${n(d.kosong_stok)} di antaranya punya stok di sistem dan akan tercatat SELISIH)`:''}${list?`\n\nTim yang belum ditandai selesai dan masih punya item kosong:\n${list}`:''}\n\nKolom yang kosong dihitung 0. Pastikan semua tim selesai dan semua perangkat sudah "✓ Semua hitungan tersimpan". Setelah Submit, counting dikunci.\n\nOK = Submit sekarang.${d.kosong?'\nBatal = lihat item yang belum diisi.':''}`)){
  if(d.kosong){Object.assign(q,{filter:'EMPTY',search:'',team:'',offset:0});await loadCount()}
  return true;
 }
 const out=await g61Rpc('grand_submit',{p_cycle:cid});if(!out)return false;
 if(out.status==='PERLU_ALASAN')throw Error(SQL72);
 await countSubmitted(cid);return true;
}
ACT['count-prev']=async()=>{const q=state.count;if(q.offset===0)return;q.offset=Math.max(0,q.offset-50);await loadCount()};
ACT['count-next']=async()=>{const q=state.count;if(!q.data||q.offset+50>=q.data.total_filtered)return;q.offset+=50;await loadCount()};
ACT['count-find']=async()=>{const q=state.count;q.search=$('#countSearch').value.trim();q.filter=$('#countFilter').value;q.offset=0;await loadCount()};
ACT['scan-count']=()=>openCountScanner();

/* ---------- Kalkulator: tambah / kurangi / ganti ke posisi, berulang ---------- */
let calcLog=[];
try{calcLog=JSON.parse(sessionStorage.getItem('calcLog')||'[]')}catch{calcLog=[]}
function calcSplit(label){return String(label||'').includes(' · ')?String(label).split(' · '):['',String(label||'')]}
function pushCalcLog(e){
 const [sku,pos]=calcSplit(e.label);
 calcLog.push({t:Date.now(),sku,pos,op:e.op,amt:e.amt,before:e.before,after:e.after});
 if(calcLog.length>200)calcLog=calcLog.slice(-200);
 try{sessionStorage.setItem('calcLog',JSON.stringify(calcLog))}catch{}
}
function calcHistHTML(){
 const [sku]=calcSplit(calc?.label);
 const mine=calcLog.filter(x=>x.sku===sku).slice(-8).reverse();
 const sym={add:'+',sub:'−',set:'=',mul:'×'};
 const rows=mine.map(x=>`<li><span class="mono small">${new Date(x.t).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Makassar'})}</span> <b>${escapeHTML(x.pos)}</b> ${sym[x.op]||''}${n(x.amt)} <span class="muted small">${n(x.before)} → ${n(x.after)}</span></li>`).join('');
 return `<div class="calc-hist"><div class="calc-hist-head"><b>Riwayat ${sku?escapeHTML(sku):'kalkulator'}</b><span class="muted small">${n(mine.length)} tercatat</span>${calcLog.length?'<button class="btn ghost sm" data-act="calc-hist-clear">Hapus semua</button>':''}</div>${rows?`<ul>${rows}</ul>`:'<p class="small muted">Belum ada riwayat untuk item ini.</p>'}</div>`;
}
ACT['calc-hist-clear']=async()=>{calcLog=[];try{sessionStorage.removeItem('calcLog')}catch{};drawCalc()};
// Simpan SKU dan posisi agar kalkulator tetap bisa mengisi baris yang benar walau tabel sudah dirender ulang.
function openCalc(input,label){calc={input,expr:'',prev:'',eq:false,label:label||'Qty',sku:input.closest('tr')?.dataset.sku||'',pos:input.dataset.pos||''};drawCalc()}
function calcLiveInput(){
 if(!calc)return null;
 if(calc.input&&calc.input.isConnected)return calc.input;
 const tr=[...document.querySelectorAll('#countTable tr[data-sku]')].find(x=>x.dataset.sku===calc.sku);
 return tr?tr.querySelector(`[data-pos="${calc.pos}"]`):null;
}
const CALC_OPS='+−×÷';
const calcFmt=v=>String(Math.round(v*1e9)/1e9).replace('.',',');
// Evaluasi ekspresi tanpa eval(): × dan ÷ didahulukan dari + dan −.
function calcEvalExpr(src){
 const s=String(src||'').replace(/[+−×÷,]+$/,'');
 if(!s)return {ok:false,empty:true};
 const toks=s.match(/\d+(?:,\d+)?|[+−×÷]/g)||[];
 if(toks.join('')!==s)return {ok:false,err:'Format tidak sah'};
 let p=0;
 const num=()=>{const t=toks[p++];if(t===undefined||!/^\d/.test(t))throw new Error('Format tidak sah');return Number(t.replace(',','.'))};
 const term=()=>{let v=num();while(toks[p]==='×'||toks[p]==='÷'){const op=toks[p++];const r=num();if(op==='÷'){if(r===0)throw new Error('Tidak bisa dibagi 0');v/=r}else v*=r}return v};
 const expr=()=>{let v=term();while(toks[p]==='+'||toks[p]==='−'){const op=toks[p++];const r=term();v=op==='+'?v+r:v-r}return v};
 try{
  const v=expr();
  if(p!==toks.length)throw new Error('Format tidak sah');
  if(!isFinite(v)||Math.abs(v)>1e12)throw new Error('Hasil terlalu besar');
  return {ok:true,v};
 }catch(e){return {ok:false,err:e.message}}
}
// Satu penekanan tombol kalkulator (layar, bukan langsung ke posisi).
function calcPress(k){
 if(!calc)return;
 let e=calc.expr;
 const isNum=/^\d$/.test(k)||k==='00'||k===',';
 if(calc.eq&&isNum)e='';
 calc.eq=false;
 if(k==='AC'){e='';calc.prev=''}
 else if(k==='⌫')e=e.slice(0,-1);
 else if(k==='%')e=e.replace(/\d+(?:,\d+)?$/,m=>calcFmt(Number(m.replace(',','.'))/100));
 else if(k==='='){const r=calcEvalExpr(e);if(r.ok){calc.prev=e;e=calcFmt(r.v);calc.eq=true}}
 else if(isNum){
  if(e.length>=30)return;
  const lone=/(^|[+−×÷])0$/.test(e);
  if(k===','){const tail=(e.match(/[^+−×÷]*$/)||[''])[0];if(!tail.includes(','))e+=(e===''||CALC_OPS.includes(e.slice(-1)))?'0,':','}
  else if(k==='00'){if(e!==''&&!lone)e+='00'}
  else if(lone)e=e.slice(0,-1)+k;
  else e+=k;
 }
 else if(CALC_OPS.includes(k)&&e!==''){
  e=e.replace(/,$/,'');
  e=CALC_OPS.includes(e.slice(-1))?e.slice(0,-1)+k:e+k;
 }
 calc.expr=e;
}
function drawCalc(){
 let ov=document.getElementById('calcOv');
 if(!calc){ov?.remove();return}
 const live=calcLiveInput();
 const cur=live&&live.value!==''?Number(live.value):0;
 const r=calcEvalExpr(calc.expr);
 const resTxt=r.empty?'':r.ok?calcFmt(r.v):r.err;
 const keys=[['AC','fn'],['%','fn'],['⌫','fn'],['÷','op'],['7',''],['8',''],['9',''],['×','op'],['4',''],['5',''],['6',''],['−','op'],['1',''],['2',''],['3',''],['+','op'],['00',''],['0',''],[',',''],['=','eq']];
 const html=`<div class="calc-box xcalc" role="dialog" aria-label="Kalkulator">
  <div class="xcalc-top"><span>Kalkulator · ${escapeHTML(calc.label)}</span><button class="xclose" data-act="calc-close" title="Tutup">×</button></div>
  <div class="xcalc-pos">Posisi saat ini: <b>${n(cur)}</b></div>
  <div class="xcalc-screen">
   <div class="xcalc-prev">${escapeHTML(calc.prev?calc.prev+' =':'')}</div>
   <div class="xcalc-expr" id="calcExpr">${escapeHTML(calc.expr||'0')}</div>
   <div class="xcalc-res${r.ok||r.empty?'':' err'}">${escapeHTML(resTxt)}</div>
  </div>
  <div class="xkeys">${keys.map(([k,c])=>`<button class="xk ${c}" data-act="calc-key" data-k="${k}">${k}</button>`).join('')}</div>
  <div class="xact">
   <button class="xa pos" data-act="calc-apply" data-op="add">+ Tambah</button>
   <button class="xa neg" data-act="calc-apply" data-op="sub">− Kurangi</button>
   <button class="xa" data-act="calc-apply" data-op="mul">× Kali</button>
   <button class="xa" data-act="calc-apply" data-op="set">= Ganti</button>
  </div>
  ${calcHistHTML()}
  <p class="small muted">Hasil ekspresi dipakai saat menekan Tambah, Kurangi, Kali, atau Ganti. Keyboard juga bisa dipakai.</p>
 </div>`;
 if(!ov){ov=document.createElement('div');ov.id='calcOv';ov.className='calc-bg';document.body.appendChild(ov)}
 ov.innerHTML=html;
 const ex=document.getElementById('calcExpr');if(ex)ex.scrollLeft=ex.scrollWidth;
}
ACT['calc-open']=async el=>{
 const wrap=el.closest('.pos-wrap,.qty-wrap');const input=wrap?.querySelector('input');if(!input||input.disabled)return;
 const tr=el.closest('tr');openCalc(input,(tr?.dataset.sku?tr.dataset.sku+' · ':'')+(el.dataset.label||'Qty'));
};
ACT['calc-key']=async el=>{calcPress(el.dataset.k);drawCalc()};
ACT['calc-apply']=async el=>{
 if(!calc)return;const op=el.dataset.op;
 const r=calcEvalExpr(calc.expr);
 if(!r.ok&&!r.empty)throw Error(r.err||'Ekspresi belum valid.');
 if(r.empty&&op!=='set')throw Error('Isi angka terlebih dahulu.');
 const amt=r.empty?0:Math.round(r.v);
 if(amt<0)throw Error('Hasil negatif tidak bisa dipakai.');
 const live=calcLiveInput();
 if(!live)throw Error('Baris tidak ditemukan. Tutup kalkulator lalu coba lagi.');
 const cur=live.value===''?0:Number(live.value);
 const next=op==='add'?cur+amt:op==='sub'?Math.max(0,cur-amt):op==='mul'?cur*amt:amt;
 if(next>999999999)throw Error('Hasil terlalu besar.');
 pushCalcLog({label:calc.label,op,amt,before:cur,after:next});
 live.value=String(next);
 live.dispatchEvent(new Event('input',{bubbles:true}));
 // Total baris langsung diperbarui, lalu disimpan lewat antrean.
 const tr=live.closest('tr[data-sku]');
 if(tr){const t=POS.reduce((a,[k])=>a+Number(tr.querySelector(`[data-pos="${k}"]`).value||0),0);tr.querySelector('.total').textContent=n(t)}
 calc.expr='';calc.prev='';calc.eq=false;drawCalc();
 if(tr)await CHG['count-row'](live); // sama dengan mengetik langsung, termasuk pesan saat internet putus
};
ACT['calc-close']=async()=>{calc=null;drawCalc()};
const CALC_KEYMAP={'Enter':'=','=':'=','Backspace':'⌫','Delete':'AC','*':'×','x':'×','/':'÷','-':'−','+':'+',',':',','.':',','%':'%'};
document.addEventListener('keydown',e=>{
 if(!calc)return;
 if(e.key==='Escape'){calc=null;drawCalc();return}
 const t=e.target;
 if(t instanceof Element&&t.closest('input,textarea,select'))return;
 if(t instanceof Element&&t.closest('button')&&(e.key==='Enter'||e.key===' '))return;
 const k=/^\d$/.test(e.key)?e.key:CALC_KEYMAP[e.key];
 if(!k)return;
 e.preventDefault();calcPress(k);drawCalc();
});

/* ---------- Scanner barcode ----------
   Inventory hanya menyimpan nama item, tidak menyimpan nomor barcode. Scan menemukan item bila isi barcode sama
   dengan (bagian) nama item; bila tidak, daftar yang sedang dibuka dibiarkan dan alasannya dijelaskan. */
async function scanFind(code){
 const q=state.count,old={search:q.search,filter:q.filter,offset:q.offset};
 const d=await rpc('count_page',{p_cycle:q.data.cycle_id,p_offset:0,p_limit:1,p_search:code,p_filter:'ALL'});
 if(!d.total_filtered)return toast(`Barcode ${code} tidak cocok dengan nama item mana pun. Inventory belum menyimpan nomor barcode, jadi cari lewat nama item.`,true);
 Object.assign(q,{search:code,filter:'ALL',offset:0});
 try{await loadCount()}catch(ex){Object.assign(q,old);throw ex}
 toast('Barcode: '+code);
}
let scanStream=null;
function stopCountScanner(){if(scanStream){scanStream.getTracks().forEach(t=>t.stop());scanStream=null}document.getElementById('scanOverlay')?.remove()}
async function openCountScanner(){
 if(!('BarcodeDetector' in window))return toast('Scanner barcode belum didukung browser ini. Gunakan Chrome Android terbaru.',true);
 stopCountScanner();
 const ov=document.createElement('div');ov.id='scanOverlay';ov.className='calc-bg';
 ov.innerHTML='<div class="calc-box"><video id="scanVideo" autoplay playsinline class="scan-video"></video><p class="small muted">Arahkan kamera ke barcode produk.</p><button class="btn" id="scanClose">Tutup</button></div>';
 document.body.appendChild(ov);
 document.getElementById('scanClose').onclick=stopCountScanner;
 try{
  scanStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}}});
  const v=document.getElementById('scanVideo');v.srcObject=scanStream;
  const det=new BarcodeDetector({formats:['ean_13','ean_8','code_128','code_39','upc_a','upc_e']});
  const loop=async()=>{if(!scanStream||!document.getElementById('scanVideo'))return;try{const codes=await det.detect(v);if(codes.length){const code=codes[0].rawValue;stopCountScanner();await scanFind(code);return}}catch(e){}requestAnimationFrame(loop)};
  requestAnimationFrame(loop);
 }catch(e){stopCountScanner();toast('Kamera tidak dapat dibuka: '+e.message,true)}
}

/* ---------- Folder per bulan (Counting, Validasi SPV, BA) ----------
   Dipakai bersama: tiap bulan jadi <details> yang bisa dibuka/tutup. Status buka/tutup disimpan di state.mf. */
const mfKeyDate=d=>(d||'').slice(0,7)||'0000-00';
const mfKeyTs=t=>{if(!t)return '0000-00';const p=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Makassar',year:'numeric',month:'2-digit'}).formatToParts(new Date(t));return `${p.find(x=>x.type==='year').value}-${p.find(x=>x.type==='month').value}`};
const mfLabel=k=>k==='0000-00'?'Tanpa tanggal':new Date(+k.slice(0,4),+k.slice(5,7)-1,1).toLocaleDateString('id-ID',{month:'long',year:'numeric'});
function monthFolders(pg,rows,keyOf,inner,meta){
 const m=new Map();for(const r of rows){const k=keyOf(r);if(!m.has(k))m.set(k,[]);m.get(k).push(r)}
 const st=state.mf||{};
 return [...m.keys()].sort().reverse().map(k=>{const g=m.get(k);const open=st[pg+'|'+k]!==false;
  return `<details class="card store-folder month-folder" data-mfkey="${pg}|${k}"${open?' open':''}><summary><span class="sf-name">${mfLabel(k)}</span><span class="sf-meta">${meta(g)}</span></summary>${inner(g)}</details>`}).join('');
}

/* ---------- v82: posisi setiap Grand SO ----------
   SO hilang dari Validasi begitu di-Approve, dan BA harus dibuat sendiri. Panel ini menunjukkan SO sedang di tahap mana. */
let g82State=null,g87State=null; // false = SQL 082 / 087 belum dijalankan
async function traceLoad(){
 if(g82State===false)return null;
 try{const d=await rpc('grand_trace',{});g82State=true;return d.rows}
 catch(ex){if(rpcMissing(ex,'grand_trace')){g82State=false;state.online=true;return null}throw ex}
}
// v87: Partial SO yang Approved dengan selisih tetapi belum punya BA.
async function traceLoadPartial(){
 if(g87State===false)return [];
 try{
  const d=await rpc('partial_belum_ba',{});g87State=true;
  await isiNomor((d.rows||[]).filter(x=>x.id));
  return (d.rows||[]).map(x=>{const [y,m,dd]=soDate(x).split('-');return {...x,no:nomorSO.get(nomorKey(x))||`SO-P-${x.store_code}-${dd}${m}${y.slice(2)}-${String(x.urut).padStart(3,'0')}`}});
 }catch(ex){if(rpcMissing(ex,'partial_belum_ba')){g87State=false;state.online=true;return []}throw ex}
}
function tracePos(x){
 const s=x.status;
 if(s==='COUNTING')return['Belum di-Submit toko',btn('Buka Counting','count-open','outline sm',{store:x.store_code,cycle:x.id})];
 if(s==='RECOUNT')return['Dikembalikan ke toko untuk hitung ulang, belum di-Submit lagi',''];
 if(s==='SUBMITTED')return[`Menunggu validasi${x.spv?' · SPV: '+escapeHTML(x.spv):'. <b class="acc-low">Belum ada SPV aktif untuk toko ini</b>'}`,btn('Validasi','val-open','primary sm',{id:x.id,store:x.store_code})];
 if(x.ba_no)return[x.ba_dibersihkan?`BA ${escapeHTML(x.ba_no)} sudah dibersihkan`:`BA <span class="mono">${escapeHTML(x.ba_no)}</span> · ${x.mgr_at?'disetujui Manager':x.spv_at?'menunggu Manager':'menunggu tanda tangan SPV'}`,x.ba_id?btn('Buka BA','trace-ba','outline sm',{id:x.ba_id}):''];
 return[`<b class="acc-low">Sudah Approved${x.approved_by?' oleh '+escapeHTML(x.approved_by):''}, BA belum dibuat</b>${Number(x.selisih)===0?' (tanpa selisih)':''}`,x.bisa_ba?btn('Buat BA','trace-make','primary sm',{id:x.id}):'<span class="small muted">Detail sudah dibersihkan</span>'];
}
const traceRow=x=>{const [t,b]=tracePos(x);return `<div class="nb-item"><div><b class="mono">${escapeHTML(x.no)}</b><small>${escapeHTML(x.store_name)} · ${escapeHTML(x.pic||'-')}${x.submitted_at?` · Submit ${fmtDT(x.submitted_at)}`:''}</small><small>${t}</small></div><div>${b}</div></div>`};
// hanya = 'BA': cukup SO yang sudah Approved tetapi belum punya BA
async function paintTrace(sel,hanya='',jenis='GRAND'){
 let rows;
 try{rows=await(jenis==='PARTIAL'?traceLoadPartial():traceLoad())}
 catch(ex){const e=$(sel);if(e)e.innerHTML=`<div class="note warning small">Daftar SO yang belum punya BA gagal dimuat: ${escapeHTML(ex?.message||'koneksi terputus')}. Tekan Refresh.</div>`;return}
 const box=$(sel);if(!box)return;
 if(!rows){box.innerHTML=g82State===false&&canManage()?'<div class="note warning small">Posisi setiap Grand SO belum aktif. Jalankan SQL <b>202612300082_posisi_so_dan_ba_gabungan.sql</b> di Supabase, lalu Refresh.</div>':'';return}
 const no=rows.filter(x=>x.status==='APPROVED'&&!x.ba_no),siap=no.filter(x=>x.bisa_ba),make=siap.length>1?btn(`Buat ${n(siap.length)} BA sekaligus`,'trace-make-all','outline sm'):'';state.trace=rows;
 if(hanya){box.innerHTML=no.length?`<details class="note warning small v-wait" open><summary><b>${n(no.length)} ${jenis==='PARTIAL'?'Partial':'Grand'} SO sudah Approved tetapi BA-nya belum dibuat</b></summary>${no.map(traceRow).join('')}${make}</details>`:'';return}
 box.innerHTML=rows.length?`<details class="note info small v-wait" ${no.length?'open':''}><summary><b>Posisi setiap Grand SO (${n(rows.length)})</b>${no.length?` · <b class="acc-low">${n(no.length)} Approved belum punya BA</b>`:''}</summary><p>SO pindah dari daftar Validasi begitu di-Approve. ${nomorState?'':'Nomor urut SO bisa bergeser bila ada SO lain di tanggal yang sama yang dihapus, jadi cocokkan juga PIC dan jam Submit.'}</p>${[...no,...rows.filter(x=>!no.includes(x))].map(traceRow).join('')}${make}</details>`:'';
}
ACT['trace-ba']=async el=>{const b=baState();b.open=el.dataset.id;b.all=[];state.validation.open=false;state.page='ba';try{const m=await g53Rpc('ba_meta',{});b.hasMeta=!!m;b.all=m||[]}catch(e){}await render()};
async function traceMake(ids){
 let k=0;const gagal=[];
 for(const id of ids){try{const x=await rpc('ba_create',{p_cycle:id});if(!x.existed)k++}catch(ex){gagal.push(ex.message)}}
 await render();toast(gagal.length?`${n(k)} BA dibuat, ${n(gagal.length)} gagal: ${gagal[0]}`:`${n(k)} BA dibuat. Lihat di menu Berita Acara.`,gagal.length>0);
}
ACT['trace-make']=el=>traceMake([el.dataset.id]);
ACT['trace-make-all']=async()=>{const ids=(state.trace||[]).filter(x=>x.bisa_ba&&x.status==='APPROVED'&&!x.ba_no).map(x=>x.id);if(ids.length&&confirm(`Buat ${n(ids.length)} BA untuk SO yang sudah Approved?`))await traceMake(ids)};

/* ---------- Validasi SPV: sistem live, 4 posisi, status, alasan Store, qty & alasan SPV ---------- */
async function showValidation(){
 const live=viewTicket();
 const v=state.validation;
 if(v.open)return loadValidation();
 const all=assignNo(await listSO({open:true}));
 // Hanya SO yang menunggu validasi. SO APPROVED dipindah ke menu Export & Pembersihan.
 v.rows=all.filter(r=>r.status==='SUBMITTED');v.wait=all.filter(r=>['COUNTING','RECOUNT'].includes(r.status));
 v.acc={};
 live();$('#content').innerHTML=`<div class="steps"><span class="sudah">Counting</span><i></i><span class="sudah">Submit Store</span><i></i><span class="on">Validasi SPV</span><i></i><span>Approved</span></div>
 <div class="card">
  <div class="card-head"><div><h3>Validasi SPV</h3><p class="muted small">Review hasil counting Store, validasi selisih, lalu approve SO.</p></div><div class="row"><span class="chip blue"><i></i>${n(v.rows.length)} SO</span></div></div>
  ${typeTabsHTML('val',v.rows)}
  <div class="toolbar"><input id="vListSearch" class="input grow" placeholder="Cari SO / Store" value="${escapeHTML(v.listQ)}"/>
   <select id="vStatus" class="input" data-change="v-status"><option value="ALL" ${v.status==='ALL'?'selected':''}>Semua Status</option><option value="SUBMITTED" ${v.status==='SUBMITTED'?'selected':''}>Validasi SPV</option></select>${sortHTML('vlist-sort',VLIST_SORT,sortSaved('tsiSO_vlistsort',VLIST_SORT))}</div>
  <div class="bulkbar"><button class="btn outline" data-act="val-sel-all">Pilih semua</button><button class="btn outline" data-act="val-sel-none">Kosongkan</button>
   <button class="btn dark" data-act="val-csv-sel">⤓ Export CSV terpilih (draft)</button><span class="muted small" id="valSelCount">${n((state.validation.sel||new Set()).size)} dipilih</span></div>
  <div id="acc69"></div><div id="vWait"></div><div id="vBody"></div><div id="vTrace"></div>
 </div>`;
 drawValRows();silently(()=>typeTabs().val==='GRAND'?paintTrace('#vTrace'):paintTrace('#vTrace','BA','PARTIAL')).catch(()=>{});
 accFill(v.rows.map(r=>r.id),v.acc);
}
function valAcc(r){const t=(r.tally||0)+(r.variance||0);return t?(r.tally||0)/t:null}
/* ---------- v73: urutan di Validasi. Pilihan diingat per perangkat. ---------- */
const VAL_SORT=[['NAMA','Nama A-Z'],['SELISIH','Selisih terbanyak'],['KURANG','Kurang terbanyak'],['LEBIH','Lebih terbanyak'],['NILAI','Nilai selisih terbesar'],['ALASAN','Belum ada alasan dulu'],['KATEGORI','Kategori'],['TIM','Tim / POS']];
const VLIST_SORT=[['BARU','Tanggal terbaru'],['LAMA','Tanggal terlama'],['SELISIH','Selisih terbanyak'],['AKURASI','Akurasi by SKU terendah'],['TOKO','Nama toko']];
const valSort=()=>isAdmin()&&state.hpp?VAL_SORT:VAL_SORT.filter(x=>x[0]!=='NILAI');
const sortSaved=(key,list)=>{let v='';try{v=localStorage.getItem(key)||''}catch(e){}return list.some(x=>x[0]===v)?v:list[0][0]};
const sortHTML=(act,list,cur)=>`<label class="sort-by"><span class="small muted">Urutkan</span><select class="input" data-change="${act}">${list.map(([v,l])=>`<option value="${v}" ${v===cur?'selected':''}>${l}</option>`).join('')}</select></label>`;
// Di layar sempit tabel Validasi digulir di dalam kotaknya sendiri: posisi gulir dijaga saat isi disegar.
function valKeep(v){
 const w=$('#valTable')?.closest('.tablewrap'),key=[v.cycle,v.offset,v.filter,v.search,sortSaved('tsiSO_valsort',valSort())].join('|'),x=w?.scrollLeft||0,y=v.viewKey===key?w?.scrollTop||0:0;v.viewKey=key;
 return ()=>{const t=$('#valTable')?.closest('.tablewrap');if(t&&(x||y)){t.scrollLeft=x;t.scrollTop=y}};
}
// Tinggi header aplikasi dipakai agar judul kolom menempel tepat di bawahnya.
// v90: di HP deretan pilihan digeser ke samping; pilihan yang aktif selalu dibawa ke dalam layar.
function geserAktif(){
 if(innerWidth>760)return;
 $$('.tabs-card,.ba-tabs,.cyc-group,.steps').forEach(b=>{const on=b.querySelector('.on');if(on&&b.scrollWidth>b.clientWidth)b.scrollLeft=on.offsetLeft-b.offsetLeft-(b.clientWidth-on.offsetWidth)/2});
}
let geserT=0;
function watchTopbar(){
 new MutationObserver(m=>{if(!geserT&&innerWidth<=760&&m.some(x=>x.addedNodes.length))geserT=requestAnimationFrame(()=>{geserT=0;geserAktif()})}).observe($('#content'),{childList:true});
 const t=$('.topbar');if(!t||!window.ResizeObserver)return;const set=()=>document.documentElement.style.setProperty('--topH',Math.floor(t.getBoundingClientRect().height)+'px');new ResizeObserver(set).observe(t);set()}
let g73State=null; // false = SQL 073 belum dijalankan
async function valPage(v){
 const a={p_cycle:v.cycle,p_offset:v.offset,p_limit:50,p_search:v.search,p_filter:v.filter},sort=sortSaved('tsiSO_valsort',valSort());
 if(sort==='NILAI'){ // v105: memakai HPP, hanya Master yang diberi izin. Kolom Cost kosong, jadi urutan lama tidak dipakai lagi.
  try{return await rpc('validasi_nilai',a)}
  catch(ex){if(!rpcMissing(ex,'validasi_nilai'))throw ex;state.online=true;toast('Urutan nilai selisih memerlukan SQL 202701020105_gabungan_104_105.sql. Sementara diurutkan menurut nama.',true);return rpc('validation_page',a)}
 }
 if(sort!=='NAMA'&&g73State!==false){
  try{const d=await rpc('validation_sorted',{...a,p_sort:sort});g73State=true;return d}
  catch(ex){if(!rpcMissing(ex,'validation_sorted'))throw ex;g73State=false;state.online=true}
 }
 return rpc('validation_page',a);
}
CHG['val-sort']=async el=>{await valSettled();try{localStorage.setItem('tsiSO_valsort',el.value)}catch(e){}g73State=null;state.validation.offset=0;await loadValidation()};
CHG['vlist-sort']=el=>{try{localStorage.setItem('tsiSO_vlistsort',el.value)}catch(e){}drawValRows()};
function valListSort(rows){
 const k=sortSaved('tsiSO_vlistsort',VLIST_SORT),d=soDate,by={LAMA:(a,b)=>d(a).localeCompare(d(b)),SELISIH:(a,b)=>(b.variance||0)-(a.variance||0),AKURASI:(a,b)=>(valAcc(a)??2)-(valAcc(b)??2),TOKO:(a,b)=>a.store_name.localeCompare(b.store_name)}[k];
 return by?[...rows].sort(by):rows;
}
function valFiltered(){const v=state.validation;const q=(v.listQ||'').trim().toLowerCase();return byTypeTab('val',v.rows).filter(r=>{if(q&&!(r.no+' '+r.store_name).toLowerCase().includes(q))return false;if(v.status!=='ALL'&&r.status!==v.status)return false;return true})}
function drawValRows(){
 const v=state.validation;v.sel=v.sel||new Set();
 const rows=valListSort(valFiltered());
 const body=$('#vBody');if(!body)return;
 const q=(v.listQ||'').trim().toLowerCase(),wait=byTypeTab('val',v.wait||[]).filter(r=>!q||(r.no+' '+r.store_name).toLowerCase().includes(q));
 const w=$('#vWait');if(w)w.innerHTML=wait.length?`<details class="note info small v-wait"><summary><b>${n(wait.length)} ${typeTabs().val==='GRAND'?'Grand':'Partial'} SO belum di-Submit toko</b>, jadi belum bisa divalidasi</summary>${wait.slice(0,30).map(r=>`<div><b>${escapeHTML(r.store_name)}</b> · <span class="mono">${escapeHTML(r.no)}</span> · ${CYC_LAB[r.status]}</div>`).join('')}${wait.length>30?`<div>dan ${n(wait.length-30)} SO lain</div>`:''}</details>`:'';
 const valRowHTML=r=>`<tr><td><input type="checkbox" data-change="val-chk" value="${r.id}" ${v.sel.has(r.id)?'checked':''}/></td><td><b class="mono">${escapeHTML(r.no)}</b><br><small class="muted">${r.so_type==='PARTIAL'?'PARTIAL':'GRAND'}</small></td><td>${escapeHTML(r.store_name)}</td><td>${fmtDate(soDate(r))}</td><td>${escapeHTML(r.pic||'-')}</td><td>${tahap(r.status)+chip(r.status)}</td><td class="num">${n(r.scope_count)}</td><td class="num"><b>${PA(valAcc(r))}</b><small class="acc-sub">${subSkuT(r.tally||0,(r.tally||0)+(r.variance||0))}</small></td><td class="num">${accQHTML(r.id,v.acc?.[r.id])}${accSHTML(r.id,v.acc?.[r.id],1)}</td><td>${btn('Validasi','val-open','primary',{id:r.id,store:r.store_code})}</td></tr>`;
 body.innerHTML=monthFolders('val',rows,r=>mfKeyDate(soDate(r)),g=>`<div class="tablewrap"><table><thead><tr><th></th><th>SO</th><th>Store</th><th>Tanggal</th><th>PIC</th><th>Status</th><th class="num">Item</th><th class="num">${L_SKU}</th><th class="num">${L_QTY}</th><th>Action</th></tr></thead><tbody>${g.map(valRowHTML).join('')}</tbody></table></div>`,g=>`${n(g.length)} SO`)||`<div class="empty">Belum ada ${typeTabs().val==='GRAND'?'Grand':'Partial'} SO yang menunggu validasi.</div>`;
}
CHG['v-status']=el=>{state.validation.status=el.value;drawValRows()};
ACT['val-open']=async el=>{if(!canManage())return openSummary(el.dataset.id,state.page);state.page='validation';const v=state.validation;v.cycle=el.dataset.id;v.accQ=null;v.reasonText='';v.open=true;v.offset=0;v.search='';v.filter='VARIANCE';state.store=el.dataset.store||state.store;await render()};
ACT['val-back']=async()=>{await valSettled();state.validation.open=false;state.validation.data=null;await render()};
// Export CSV draft dari Validasi: SO yang masih SUBMITTED (belum approved). Tidak menandai SO sebagai sudah diexport.
const valSelItems=()=>{const v=state.validation;const items=v.rows.filter(r=>v.sel.has(r.id)&&r.status==='SUBMITTED').map(exportItem);if(!items.length)throw Error('Pilih minimal satu SO yang sedang validasi.');return items};
function updateValSelCount(){const l=$('#valSelCount');if(l)l.textContent=`${n((state.validation.sel||new Set()).size)} dipilih`}
ACT['val-sel-all']=()=>{const v=state.validation;v.sel=new Set(valFiltered().map(r=>r.id));drawValRows()};
ACT['val-sel-none']=()=>{state.validation.sel=new Set();drawValRows()};
CHG['val-chk']=el=>{const v=state.validation;v.sel=v.sel||new Set();el.checked?v.sel.add(el.value):v.sel.delete(el.value);updateValSelCount()};
ACT['val-csv-sel']=async()=>{const items=valSelItems();const k=await exportCombined(items,{draft:true});toast(`CSV draft diunduh: ${n(items.length)} SO, ${n(k)} baris.`)};
/* v72: satu alasan untuk semua item selisih. Alasan per item tetap bisa diubah di tabel. */
/* v104: pilihan Reason, sama untuk kolom Reason Partial SO dan alasan di Validasi SPV. Selalu boleh diketik sendiri. */
const REASON_GRUP=[
 ['Hitungan',['Salah hitung','Salah input angka hitungan','Terhitung dua kali','Ada rak / area yang terlewat dihitung','Stok gudang / cadangan belum dihitung','Tercampur dengan item lain','Barang pindah rak saat dihitung']],
 ['Penjualan',['Belum input penjualan','Salah input item saat penjualan','Penjualan terinput dua kali','Penjualan dibatalkan (void) belum dikoreksi','Penjualan online belum diinput','Terjual saat SO berlangsung','Booking / titipan pelanggan belum dicatat']],
 ['Barang masuk & transfer',['Belum input barang masuk / transfer','Belum input transfer keluar','Salah input jumlah barang masuk','Jumlah kiriman tidak sesuai surat jalan','Salah kirim item dari gudang / toko lain','Barang masih dalam perjalanan','Transfer terinput dua kali']],
 ['Retur & tukar',['Retur pelanggan belum diinput','Tukar ukuran / warna belum diinput','Retur ke gudang / supplier belum diinput']],
 ['Kondisi barang',['Barang hilang','Dugaan pencurian','Barang rusak / reject belum dicatat','Barang lama ditemukan kembali','Barang di permak / laundry']],
 ['Label & data sistem',['Salah input warna / ukuran','Salah label / barcode','Nama atau varian item di sistem berubah','Stok awal di sistem salah','Inventory belum di-update sebelum SO','Selisih SO sebelumnya belum di-adjust']],
 ['Pemakaian',['Dipakai display / manekin','Dipinjam untuk foto / event','Hadiah / bonus / sampel belum dicatat','Dipakai untuk seragam / kebutuhan toko']]];
/* Daftar pilihan dibuat sekali saat tombol ditekan, jadi tabel tetap ringan. Pilihan masuk lewat jalur simpan yang sama dengan mengetik. */
const reasonBtn=(off=false,label='Pilih alasan')=>off?'':`<button type="button" class="rs-btn" data-act="reason-pilih" title="${label}" aria-label="${label}" aria-haspopup="listbox"></button>`;
function reasonTutup(fokus=false){const p=$('#reasonPop');if(!p)return;const i=p.tuju;p.remove();if(fokus&&i?.isConnected)i.focus()}
ACT['reason-pilih']=async el=>{
 const i=el.parentElement.querySelector('input:not([type="hidden"]),textarea'),buka=$('#reasonPop')?.tuju===i;reasonTutup();
 if(!i||i.disabled||buka)return;
 const p=document.createElement('div');p.id='reasonPop';p.tuju=i;
 p.innerHTML=`<div class="rs-kotak" role="listbox" aria-label="Pilih alasan"><div class="rs-kepala"><b>Pilih alasan</b><button type="button" class="link-btn" data-act="reason-ketik">Ketik sendiri</button></div>
  <div class="rs-daftar">${REASON_GRUP.map(([g,l])=>`<div class="rs-grup"><small>${escapeHTML(g)}</small>${l.map(x=>`<button type="button" role="option" aria-selected="${i.value.trim()===x}" data-act="reason-ambil" data-v="${escapeHTML(x)}">${escapeHTML(x)}</button>`).join('')}</div>`).join('')}</div>${i.value.trim()?'<div class="rs-kaki"><button type="button" class="link-btn muted-link" data-act="reason-ambil" data-v="">Kosongkan</button></div>':''}</div>`;
 document.body.appendChild(p);
 if(innerWidth>760){
  const k=p.firstElementChild,a=el.parentElement.getBoundingClientRect(),h=k.offsetHeight,w=k.offsetWidth,bawah=innerHeight-a.bottom-8;
  k.style.left=Math.max(8,Math.min(a.right-w,innerWidth-w-8))+'px';k.style.top=(bawah>=h||bawah>=a.top-8?Math.min(a.bottom+4,innerHeight-h-8):Math.max(8,a.top-h-4))+'px';
 }
 p.querySelector('[aria-selected="true"]')?.scrollIntoView({block:'center'});
};
ACT['reason-ketik']=async()=>reasonTutup(true);
ACT['reason-ambil']=async el=>{
 const i=$('#reasonPop')?.tuju;reasonTutup();
 if(!i?.isConnected){toast('Tabel baru saja diperbarui. Pilih lagi alasannya.',true);return}
 if(i.value===el.dataset.v)return;
 i.value=el.dataset.v;i.title=i.value;i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new Event('change',{bubbles:true}));
};
document.addEventListener('pointerdown',e=>{const p=$('#reasonPop');if(p&&!e.target.closest('.rs-kotak')&&!e.target.closest('.rs-btn'))reasonTutup()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('#reasonPop')){e.stopPropagation();reasonTutup(true)}},true);
document.addEventListener('scroll',e=>{if(innerWidth>760&&$('#reasonPop')&&!e.target.closest?.('#reasonPop'))reasonTutup()},true);
function reasonAllHTML(sum,v){
 const none=Math.max(0,(sum.blocking_skus||0)-(sum.missing_skus||0)),q=v.search?` yang cocok dengan pencarian "${escapeHTML(v.search)}"`:'';
 return `<section class="card reason-all"><div><h3>Satu alasan untuk semua selisih</h3><p class="small muted">${none?`<b class="acc-low">${n(none)} item selisih belum ada alasannya.</b> Isi sekali di sini, atau satu per satu di tabel.`:'Semua item selisih sudah ada alasannya. Alasan per item tetap bisa diubah di tabel.'}</p></div>
  <div class="row"><div class="rs-isi grow"><input id="reasonAll" class="input" maxlength="500" placeholder="Pilih atau ketik alasan" value="${escapeHTML(v.reasonText||'')}"/>${reasonBtn()}</div>${btn('Isi semua selisih','val-reason-all','primary')}</div>
  <div class="row small"><label><input type="checkbox" id="reasonReplace" ${none?'':'checked'}/> Ganti juga alasan yang sudah ada</label><label id="reasonRepeatWrap" class="hidden"><input type="checkbox" id="reasonRepeat" checked/> Isi juga Catatan Selisih Berulang yang kosong</label>${q?`<span class="muted">Hanya untuk item${q}.</span>`:''}</div></section>`;
}
ACT['val-reason-all']=async()=>{
 await valSettled(true);
 const v=state.validation,note=$('#reasonAll').value.trim(),replace=$('#reasonReplace').checked,wrap=$('#reasonRepeatWrap'),repeat=!!wrap&&!wrap.classList.contains('hidden')&&$('#reasonRepeat').checked;
 v.reasonText=note;
 if(note.length<5)throw Error('Alasan minimal 5 karakter.');
 if(!confirm(`Isi alasan ini ke semua item selisih${replace?', termasuk yang sudah ada alasannya':' yang belum ada alasannya'}${v.search?` dan cocok dengan "${v.search}"`:''}?\n\n"${note}"`))return;
 let out;
 try{out=await rpc('reason_all',{p_cycle:v.data.cycle_id,p_note:note,p_replace:replace,p_search:v.search||'',p_repeat:repeat})}
 catch(ex){if(rpcMissing(ex,'reason_all')){state.online=true;throw Error('Jalankan SQL 202612290072_alasan_di_validasi.sql di Supabase dulu.')}throw ex}
 v.reasonText='';toast(out.item||out.catatan_berulang?`Alasan diisi ke ${n(out.item)} item${out.catatan_berulang?`, catatan berulang ${n(out.catatan_berulang)} item`:''}.`:'Tidak ada item yang perlu diisi.');
 await loadValidation();
};
// v83: selama ada kolom yang sedang diketik atau disimpan, tabel tidak digambar ulang. Yang diperbarui hanya angka
// ringkasan, Total, Status, dan kolom yang tidak sedang diedit, sehingga ketikan dan posisi kursor tidak hilang.
let valQueue=Promise.resolve(),valPending=0;
const valTyping=()=>valPending>0||!!document.activeElement?.matches?.('#valTable input,#valTable textarea');
function valPatch(html){
 const box=document.createElement('template');box.innerHTML=html;
 for(const q of ['.mini-row','#valTop','.seg','.pager']){const a=$('#content '+q),b=box.content.querySelector(q);if(a&&b)a.replaceWith(b)}
 const fresh=new Map([...box.content.querySelectorAll('#valTable tr[data-sku]')].map(t=>[t.dataset.sku,t]));
 $$('#valTable tr[data-sku]').forEach(tr=>{
  const nw=fresh.get(tr.dataset.sku),stCell=tr.querySelector('.st-cell'),total=stCell.previousElementSibling;
  if(!nw){ // sudah tidak masuk filter (mis. menjadi TALLY): hitung dari isi barisnya sendiri
   const num=f=>Number(tr.querySelector(`[data-f="${f}"]`)?.defaultValue||0),t=POS.reduce((a,[k])=>a+num(k),0),d=t-num('system');
   total.innerHTML=`<b>${n(t)}</b>`;
   stCell.innerHTML=`<div class="st-line">${statusCell(d?'SELISIH':'TALLY',tr.querySelector('.reason-in').defaultValue)}<span class="delta num ${d<0?'neg':d>0?'pos':''}">${signed(d)}</span></div>`;
   return;
  }
  total.innerHTML=nw.querySelector('.st-cell').previousElementSibling.innerHTML;stCell.innerHTML=nw.querySelector('.st-cell').innerHTML;
  tr.querySelectorAll('[data-f]').forEach(x=>{
   const y=nw.querySelector(`[data-f="${x.dataset.f}"]`);
   if(y&&x!==document.activeElement&&x.value===x.defaultValue){x.defaultValue=y.defaultValue;x.value=y.defaultValue}
  });
 });
}
// Tombol di Validasi menunggu semua isian terkirim. Approve ditahan bila ada isian yang gagal tersimpan.
async function valSettled(strict){
 await valQueue;
 if(strict&&$$('#valTable [data-f]').some(x=>x.value!==x.defaultValue))throw Error('Ada isian yang belum tersimpan. Perbaiki isian itu dulu, lalu ulangi.');
}
async function loadValidation(){
 if(!canManage())throw Error('Validasi hanya untuk SPV/Admin.');
 const v=state.validation;
 const live=viewTicket();
 const data=await valPage(v);live();
 const before=v.viewKey,was=v.data?.status;v.data=data;const keep=valKeep(v);
 // v50: SO yang detailnya sudah dipindah ke Drive tidak punya baris item lagi -> tampilkan ringkasan + link Drive
 if(data.archived){v.open=false;state.sum={cycle:v.cycle,from:'validation'};state.page='summary';$('#topTitle').textContent=PAGE.summary[0];$('#topSubtitle').textContent=PAGE.summary[1];return showSummary()}
 const st=data.status,sum=data.summary||{};
 const tally=sum.tally_skus||0,variance=sum.variance_skus||0,complete=tally+variance;
 const acc=complete?tally/complete:null;
 const mini=(cls,l,val,sub)=>`<div class="mini ${cls}"><small>${l}</small><b>${val}</b><span>${sub||''}</span></div>`;
 const editable=st==='SUBMITTED';
 const grand82=(v.rows||[]).concat(v.wait||[],state.trace||[]).some(r=>r.id===v.cycle&&(r.so_type==='GRAND'||'ba_no' in r));
 const noBA=!grand82&&st==='APPROVED'&&(sum.total_skus||0)>0&&sum.variance_skus===0&&sum.missing_skus===0;
 const rowHTML=x=>{const reason=x.spv_note||x.store_note||'';const delta=x.delta==null?'—':signed(x.delta);return `<tr data-sku="${escapeHTML(x.sku)}">
   <td class="nm"><div class="nm-sub">${nameBadge(x.name,x.category)}${x.team?`<span class="team-tag">${escapeHTML(x.team)}</span>`:''}</div></td>
   ${editable
     ?`<td class="num sys-cell"><input class="input count-num" data-change="val-field" data-f="system" type="number" min="0" step="1" inputmode="numeric" value="${x.system??''}"/></td>`
     :`<td class="num sys-cell">${n(x.system)}</td>`}
   ${POS.map(([k])=>editable
     ?`<td class="num"><input class="input count-num" data-change="val-field" data-f="${k}" type="number" min="0" step="1" inputmode="numeric" value="${x[k]??''}"/></td>`
     :`<td class="num">${x[k]==null?'—':n(x[k])}</td>`).join('')}
   <td class="num"><b>${x.total==null?'—':n(x.total)}</b></td>
   <td class="st-cell"><div class="st-line">${statusCell(x.status,reason)}<span class="delta num ${x.delta<0?'neg':x.delta>0?'pos':''}">${delta}</span></div>${data.sort==='NILAI'&&x.delta&&state.hpp?`<small class="val-nilai">${x.nilai==null?'belum ada HPP':rp(x.nilai,true)}</small>`:''}</td>
   <td><div class="rs-isi"><textarea class="input reason-in" rows="${Math.min(3,Math.ceil(reason.length/28)||1)}" data-change="val-field" data-f="reason" maxlength="500" placeholder="Alasan" title="${escapeHTML(reason)}" ${editable?'':'disabled'}>${escapeHTML(reason)}</textarea>${reasonBtn(!editable)}</div></td></tr>`};
 const html=`<div class="crumb"><button class="btn ghost" data-act="val-back">← Daftar SO</button><span class="muted small">${escapeHTML(labelStore(state.store)||'')}</span></div>
 <div class="mini-row">${mini('','Total Item',n(sum.total_skus),'Seluruh item dalam SO')}${mini('o','Variance',n(variance),'item selisih')}${mini('g',L_SKU,PA(acc),`<span class="acc-sub">${subSku(tally,complete)}</span>`)}${mini('g',L_QTY,accQHTML(v.cycle,v.accQ?.[v.cycle]),accSHTML(v.cycle,v.accQ?.[v.cycle]))}${mini('a','Belum Lengkap',n(sum.missing_skus),'Posisi belum lengkap')}${mini('r','Blokir Approve',n(sum.blocking_skus),'Approve diblokir bila > 0')}</div><div id="acc69"></div><div id="hppBox"></div>
 <div id="valTop">${(sum.blocking_skus||0)>0?`<div class="note warning">${n(sum.blocking_skus)} item belum lengkap atau selisih belum beralasan. Approve diblokir sampai diperbaiki.</div>`:''}
 ${editable&&variance>0?reasonAllHTML(sum,v):''}
 </div>${noBA?`<div class="note info">SO ini 100% akurasi tanpa selisih, jadi tidak perlu Berita Acara maupun adjustment. SO dianggap selesai.</div>`:''}
 <div id="valRepeatBanner"></div>
 <div class="card">
  <div class="card-head"><div class="row"><h3>Detail Validasi</h3>${noBA?chip('APPROVED','Selesai · tanpa BA'):chip(st)}</div>
   <div class="row">${editable?btn('Kembalikan ke Store (Recount)','val-recount','danger')+btn('Approve SO','val-approve','primary'):''}${st==='APPROVED'&&!noBA?btn(v.baCycle===data.cycle_id?'Buka BA':'Buat BA','ba-create','primary',{id:data.cycle_id}):''}${st==='APPROVED'&&!data.archived?btn('Export CSV','val-export','dark'):''}${st==='APPROVED'&&isAdmin()?btn('Hapus Permanen','so-hard-del','danger',{id:data.cycle_id}):''}</div></div>
  <div class="toolbar">
   <div class="seg" role="tablist" aria-label="Tampilan Item">
    <button class="${v.filter==='VARIANCE'?'on':''}" data-act="val-filter" data-v="VARIANCE">Variance (${n(sum.variance_skus)})</button>
    <button class="${v.filter==='ALL'?'on':''}" data-act="val-filter" data-v="ALL">Semua (${n(sum.total_skus)})</button>
   </div>
   <input id="valSearch" class="input grow" placeholder="Cari item / nama" value="${escapeHTML(v.search)}"/>${btn('Cari','val-find','outline')}${rstHTML('validation')}${sortHTML('val-sort',valSort(),sortSaved('tsiSO_valsort',valSort()))}</div>${g73State===false?'<div class="note warning small">Urutan belum aktif di server. Admin perlu menjalankan SQL <b>202612290073_urutan_validasi.sql</b> di Supabase.</div>':''}
  <div class="tablewrap"><table id="valTable" class="val-table"><colgroup><col class="v-item"/><col class="v-system"/><col class="v-pos"/><col class="v-pos"/><col class="v-pos"/><col class="v-pos"/><col class="v-total"/><col class="v-status"/><col class="v-reason"/></colgroup><thead><tr><th class="item-head">Item & Warna</th><th class="num">System</th>${POS.map(([,l])=>`<th class="num">${l}</th>`).join('')}<th class="num">Total Store</th><th>Status</th><th>Alasan</th></tr></thead><tbody>${data.items.map(rowHTML).join('')||'<tr><td colspan="9" class="empty">Tidak ada item.</td></tr>'}</tbody></table></div>
  <div class="pager"><span class="small muted">${n(data.total_filtered?v.offset+1:0)}–${n(Math.min(v.offset+50,data.total_filtered))} / ${n(data.total_filtered)} item</span><div class="row">${btn('← Sebelumnya','val-prev','outline')}${btn('Berikutnya →','val-next','outline')}</div></div>
  <div class="footerhint">Jika hitungan fisik tim Store salah, pilih <b>Recount ke Store</b> agar tim Store menghitung ulang seluruh item dalam SO ini. Jika hanya koreksi validasi SPV, edit System, posisi, atau Alasan di tabel lalu Approve ulang. Semua tindakan dicatat di audit.</div>
 </div>`;
 if(v.viewKey===before&&was===st&&valTyping())valPatch(html);
 else{$('#content').innerHTML=html;keep()}
 hppSO(v.cycle);
renderPresence();
decorateValRepeat(data);
if(!v.accQ||!(v.cycle in v.accQ))accFill([v.cycle],v.accQ={});
}
// Enter pada kolom Alasan = simpan, bukan baris baru.
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing&&e.target.matches?.('#valTable .reason-in')){e.preventDefault();e.target.blur()}});
CHG['val-field']=el=>{
 const tr=el.closest('tr[data-sku]'),v=state.validation,cid=v.data?.cycle_id;if(!tr||!cid)return;
 const save=async()=>{
  // Kolom lain di baris ini yang masih diketik belum dikirim; ia menyusul saat selesai diketik.
  const at=f=>tr.querySelector(`[data-f="${f}"]`),get=f=>{const x=at(f);return x===document.activeElement&&x!==el?x.defaultValue:x.value};
  const qty={},raw={};
  // Kolom yang dikosongkan dianggap 0.
  for(const f of ['system',...POS.map(([k])=>k)]){
   const q=raw[f]=get(f);
   if(at(f).validity.badInput||(q!==''&&!/^\d+$/.test(q)))throw Error('Qty harus bilangan bulat >=0.');
   qty[f]=q===''?0:Number(q);
  }
  raw.reason=get('reason');const note=raw.reason.replace(/\s*\n\s*/g,' ').trim();
  tr.classList.add('row-saving');
  try{
   await rpc('validate_edit',{p_cycle:cid,p_sku:tr.dataset.sku,p_system:qty.system,p_display:qty.display,p_reject:qty.reject,p_rak_utama:qty.rak_utama,p_rak_cadangan:qty.rak_cadangan,p_note:note});
   for(const f in raw){const x=at(f),same=x.value===raw[f];x.defaultValue=raw[f];if(same&&x!==document.activeElement)x.value=raw[f]}
   v.accQ=null;toast('Data item tersimpan');
  }finally{tr.classList.remove('row-saving')}
 };
 valPending++;
 const job=valQueue.then(save).finally(()=>{valPending--});
 valQueue=job.catch(()=>{});
 // Ringkasan dimuat sekali setelah semua isian beruntun selesai terkirim.
 return job.then(async()=>{if(!valPending&&state.page==='validation'&&v.open&&v.data?.cycle_id===cid)await loadValidation()});
};
ACT['val-filter']=async el=>{await valSettled();const v=state.validation;v.filter=el.dataset.v;v.offset=0;await loadValidation()};
ACT['val-find']=async()=>{await valSettled();const v=state.validation;v.search=$('#valSearch').value.trim();v.offset=0;await loadValidation()};
ACT['val-prev']=async()=>{await valSettled();const v=state.validation;v.offset=Math.max(0,v.offset-50);await loadValidation()};
ACT['val-next']=async()=>{await valSettled();const v=state.validation;if(!v.data||v.offset+50>=v.data.total_filtered)return;v.offset+=50;await loadValidation()};
ACT['val-approve']=async()=>{const v=state.validation;await valSettled(true);await repeatApproveGuard(v.data.cycle_id);const id=v.data.cycle_id,grand=await cycleIsGrand(id),g88=grand?await s88Rpc('grand_satu_so',{p_cycle:id}).catch(()=>null):null;if(!confirm(`Approve SO? Setelah disetujui, hasil akan dikunci.${g88?.buka?.length?`\n\nMasih ada ${n(g88.buka.length)} Grand SO lain di toko ini yang belum Submit. Bila ada SKU yang sama, kekurangannya dicatat di SO yang Submit paling akhir. Jangan menghapus jadwal itu setelah Approve.`:''}`))return;await rpc('approve',{p_cycle:id});v.accQ=null;
 // v87: BA langsung dibuat setelah Approve agar SO tidak hilang di antara Validasi dan Berita Acara. Partial tanpa selisih tidak perlu BA.
 let msg='SO berhasil APPROVED',gagal=false;
 await refreshDashboard();await loadValidation();
 if(grand||(v.data?.cycle_id===id&&v.data.summary?.variance_skus>0)){
  try{const x=await rpc('ba_create',{p_cycle:id});v.baId=x.id;v.baCycle=id;msg=x.existed?`SO Approved. ${x.ba_no} diperbarui.`:'SO Approved dan BA sudah dibuat.'}
  catch(ex){gagal=true;msg=`SO sudah Approved, tetapi BA belum dibuat: ${ex.message}. Klik Buat BA.`}
  if(state.page==='validation'&&v.open&&v.data?.cycle_id===id)await loadValidation();
 }
 toast(msg,gagal)};
ACT['val-recount']=async()=>{
 await valSettled();
 const v=state.validation;
 if(v.data?.status!=='SUBMITTED')throw Error('Recount hanya dapat dilakukan pada SO yang sedang divalidasi.');
 const reason=prompt('Alasan kesalahan hitung Store (minimal 10 karakter):');
 if(reason===null)return;
 if(reason.trim().length<10||reason.trim().length>500)throw Error('Alasan Recount harus 10-500 karakter.');
 if(!confirm('Kembalikan SELURUH SO ini ke tim Store untuk Recount?\n\nStatus menjadi RECOUNT. Tim Store harus Submit ulang sebelum SPV melakukan Validasi dan Approve. Data SO sebelumnya tidak dihapus dari audit.'))return;
 await rpc('recount',{p_cycle:v.data.cycle_id,p_reason:reason.trim()});
 toast('SO dikembalikan ke Store untuk Recount.');
 v.open=false;v.data=null;
 await refreshDashboard();await render();
};
ACT['val-export']=async()=>{const v=state.validation;const k=await exportCombined([{id:v.data.cycle_id,no:'SO',store:labelStore(state.store),date:'',type:''}]);toast(`CSV diunduh: ${n(k)} item`)};

/* ---------- v49: Selisih Berulang (notifikasi, riwayat SO sebelumnya, catatan alasan berulang) ----------
   Butuh SQL 202612090049_selisih_berulang.sql. Jika SQL belum dipasang, Counting/Validasi tetap berjalan
   seperti sebelumnya (fitur ini diam-diam dinonaktifkan) dan menu Selisih Berulang menampilkan petunjuk. */
let repeatAvailable=true;
const repeatMissingRpc=ex=>/PGRST202|42883|Could not find the function|does not exist/i.test(String(ex?.code||'')+' '+String(ex?.message||''));
async function repeatRpc(name,args){
 if(!repeatAvailable)return null;
 try{return await rpc(name,args)}
 catch(ex){if(repeatMissingRpc(ex)){repeatAvailable=false;state.online=true;return null}throw ex}
}
const repeatSigned=v=>v===null||v===undefined?'—':signed(v);
function repeatHistHTML(hist){
 if(!hist||!hist.length)return '<div class="muted small">Belum ada riwayat.</div>';
 return `<div class="tablewrap"><table class="repeat-hist-table"><thead><tr><th>Tanggal SO</th><th>PIC SO</th><th>Tim</th><th>Input/Edit Terakhir</th><th>Approve SPV</th><th class="num">Sistem</th><th class="num">Aktual</th><th class="num">Selisih</th><th>Alasan Selisih</th><th>Catatan Selisih Berulang</th></tr></thead><tbody>${
  hist.map(h=>`<tr><td><b>${fmtDate(h.so_date)}</b><br><small class="muted">${escapeHTML(h.so_type||'')}</small></td><td>${escapeHTML(h.pic||'—')}</td><td>${escapeHTML(h.team||'—')}</td><td>${escapeHTML(h.counter||'—')}</td><td>${escapeHTML(h.approved_by||'—')}${h.approved_at?`<br><small class="muted">${trackDateTime(h.approved_at)}</small>`:''}</td><td class="num">${trackNum(h.system)}</td><td class="num">${trackNum(h.actual)}</td><td class="num"><b class="${Number(h.diff)<0?'neg':'pos'}">${repeatSigned(h.diff)}</b></td><td>${escapeHTML(h.reason||'—')}</td><td>${h.repeat_note?`${escapeHTML(h.repeat_note)}<br><small class="muted">${escapeHTML(h.repeat_note_by||'')}${h.repeat_note_at?' · '+trackDateTime(h.repeat_note_at):''}</small>`:'<span class="muted">—</span>'}</td></tr>`).join('')
 }</tbody></table></div>`;
}
function repeatNoteMeta(info){return info&&info.note_by?`Diisi ${escapeHTML(info.note_by)}${info.note_at?' · '+trackDateTime(info.note_at):''}`:''}
function repeatRowHTML(sku,info,cols,editable,kind){
 const ke=Number(info.count||0)+1;
 const last=info.last_date||(info.history&&info.history[0]&&info.history[0].so_date);
 const first=(info.history||[])[0]||{};
 return `<tr class="repeat-row" data-rsku="${escapeHTML(sku)}"><td colspan="${cols}"><div class="repeat-box">
  <div class="repeat-head"><span class="repeat-badge">⚠ SELISIH BERULANG · ke-${n(ke)}</span>
   <span class="small">Item ini sudah <b>${n(info.count)}×</b> selisih pada SO sebelumnya. Terakhir: <b>${fmtDate(last)}</b> · PIC <b>${escapeHTML(first.pic||'—')}</b> · selisih <b>${repeatSigned(first.diff)}</b>${first.reason?` · alasan: ${escapeHTML(first.reason)}`:''}</span>
   <button class="btn ghost small" data-act="repeat-toggle">Lihat riwayat</button></div>
  <div class="repeat-hist hidden">${repeatHistHTML(info.history)}</div>
  ${kind==='count'?'':`<label class="repeat-note-lbl">Catatan Selisih Berulang <small class="muted">(kenapa bisa selisih lagi? wajib sebelum Approve)</small>
   <input class="input repeat-note ${String(info.note||'').trim()?'':'needs-reason'}" data-change="repeat-note" data-kind="${kind}" maxlength="500" placeholder="Contoh: barang pindah lokasi ke rak cadangan & belum discan, sama seperti SO sebelumnya" value="${escapeHTML(info.note||'')}" ${editable?'':'disabled'}/></label>
  <small class="muted repeat-meta">${repeatNoteMeta(info)}</small>`}
 </div></td></tr>`;
}
function setRepeatVisible(tr,status){
 const nx=tr&&tr.nextElementSibling;
 const has=!!(nx&&nx.classList.contains('repeat-row'));
 if(has)nx.classList.toggle('hidden',status!=='SELISIH');
 if(tr)tr.classList.toggle('repeat-flag',has&&status==='SELISIH');
}
function rowBySku(tableSel,sku){return $$(tableSel+' tr[data-sku]').find(t=>t.dataset.sku===sku)}
// Counting: item yang pernah selisih lalu kembali SELISIH mendapat peringatan + catatan.
async function decorateCountRepeat(data){
 try{
  const skus=(data.items||[]).map(x=>x.sku);if(!skus.length)return;
  const res=await repeatRpc('repeat_lookup',{p_cycle:data.cycle_id,p_skus:skus});
  if(!res||state.count.data!==data)return;
  const map=res.items||{};state.count.repeat=map;
  const edit=data.status==='COUNTING'||data.status==='RECOUNT'||(canManage()&&data.status==='SUBMITTED');
  for(const x of data.items){
   const info=map[x.sku];if(!info)continue;
   const tr=rowBySku('#countTable',x.sku);if(!tr||tr.nextElementSibling?.classList.contains('repeat-row'))continue;
   tr.insertAdjacentHTML('afterend',repeatRowHTML(x.sku,info,tr.children.length||8,edit,'count'));
   setRepeatVisible(tr,x.status);
  }
 }catch(ex){console.warn('Selisih berulang (Counting):',ex)}
}
// Validasi: banner ringkasan + baris peringatan per item.
function valRepeatBannerHTML(res){
 if(!res||!res.repeat_skus)return '';
 const miss=(res.items||[]).filter(i=>!String(i.note||'').trim());
 return `<div class="note ${miss.length?'warning':'info'} repeat-banner"><b>⚠ ${n(res.repeat_skus)} item SELISIH BERULANG</b> pada SO ini (pernah selisih di SO sebelumnya).
  ${miss.length?` <b>${n(miss.length)} item belum memiliki Catatan Selisih Berulang</b> — wajib diisi sebelum Approve.`:' Semua item sudah memiliki catatan.'}
  <div class="repeat-chips">${(res.items||[]).slice(0,30).map(i=>`<span class="chip ${String(i.note||'').trim()?'green':'red'}" title="${escapeHTML(i.note||'Belum ada catatan')}"><i></i>${escapeHTML(i.name)} · ke-${n(Number(i.count)+1)}</span>`).join('')}${res.items.length>30?`<span class="muted small">+${n(res.items.length-30)} item lain</span>`:''}</div>
  <div class="small muted">Gunakan tab Variance lalu cari nama item untuk mengisi catatannya. Riwayat lengkap ada di menu <b>Selisih Berulang</b>.</div></div>`;
}
async function decorateValRepeat(data){
 try{
  if(await cycleIsGrand(data.cycle_id)){if(state.validation.data===data)state.validation.repeat=null;satuTandai('#valTable',data.cycle_id,data.items.map(x=>x.sku),()=>state.validation.data===data&&state.page==='validation',true);return}
  const res=await repeatRpc('repeat_cycle',{p_cycle:data.cycle_id});
  if(!res||state.validation.data!==data)return;
  state.validation.repeat=res;
  const box=$('#valRepeatBanner');if(box)box.innerHTML=valRepeatBannerHTML(res);
  $('#reasonRepeatWrap')?.classList.toggle('hidden',!(res.items||[]).some(i=>!String(i.note||'').trim()));
  const editable=data.status==='SUBMITTED'||data.status==='APPROVED';
  for(const it of res.items||[]){
   const tr=rowBySku('#valTable',it.sku);if(!tr||tr.nextElementSibling?.classList.contains('repeat-row'))continue;
   tr.insertAdjacentHTML('afterend',repeatRowHTML(it.sku,it,tr.children.length||9,editable,'val'));
   tr.classList.add('repeat-flag');
  }
 }catch(ex){console.warn('Selisih berulang (Validasi):',ex)}
}
// v61: Grand SO tidak memakai peringatan maupun catatan selisih berulang. Riwayat selisihnya tetap tercatat.
const cycleTypes=new Map();
async function cycleIsGrand(cid){
 if(!cycleTypes.has(cid)){
  const find=l=>(l||[]).find(r=>r.id===cid);
  const row=find(state.validation.rows)||find(state.count.cycles)||find(await listSO({store:state.store}));
  if(!row)return false;
  cycleTypes.set(cid,soTypeOf(row));
 }
 return cycleTypes.get(cid)==='GRAND';
}
async function repeatApproveGuard(cycleId){
 if(await cycleIsGrand(cycleId))return;
 const res=await repeatRpc('repeat_cycle',{p_cycle:cycleId});
 if(!res)return;
 const miss=(res.items||[]).filter(i=>!String(i.note||'').trim());
 if(miss.length)throw Error(`Approve ditahan: ${n(miss.length)} item SELISIH BERULANG belum memiliki Catatan Selisih Berulang (${miss.slice(0,5).map(i=>i.name).join(', ')}${miss.length>5?', …':''}). Isi catatan kenapa selisih terjadi lagi, lalu Approve.`);
}
ACT['repeat-toggle']=el=>{const box=el.closest('.repeat-box');const h=box?.querySelector('.repeat-hist');if(!h)return;h.classList.toggle('hidden');el.textContent=h.classList.contains('hidden')?'Lihat riwayat':'Tutup riwayat'};
CHG['repeat-note']=async el=>{
 const tr=el.closest('tr.repeat-row');if(!tr)return;
 const kind=el.dataset.kind;const sku=tr.dataset.rsku;
 const cid=kind==='val'?state.validation.data?.cycle_id:state.count.data?.cycle_id;if(!cid)return;
 const v=el.value.trim();
 if(v&&v.length<5)throw Error('Catatan selisih berulang minimal 5 karakter.');
 const out=await rpc('repeat_note_set',{p_cycle:cid,p_sku:sku,p_note:v});
 el.classList.toggle('needs-reason',!v);
 const meta=tr.querySelector('.repeat-meta');if(meta)meta.innerHTML=v?repeatNoteMeta(out):'';
 if(kind==='val'&&state.validation.repeat){
  const it=(state.validation.repeat.items||[]).find(i=>i.sku===sku);if(it){it.note=v;it.note_by=out.note_by;it.note_at=out.note_at}
  const box=$('#valRepeatBanner');if(box)box.innerHTML=valRepeatBannerHTML(state.validation.repeat);
 }else if(kind==='count'&&state.count.repeat&&state.count.repeat[sku]){Object.assign(state.count.repeat[sku],{note:v,note_by:out.note_by,note_at:out.note_at})}
 toast(v?'Catatan selisih berulang tersimpan':'Catatan selisih berulang dikosongkan');
};

// Menu laporan Selisih Berulang
async function showRepeat(){
 const live=viewTicket();
 const r=state.repeat;
 if(state.me.role==='store')r.store=state.me.store_code;
 else if(r.store&&!state.stores.some(x=>x.code===r.store))r.store='';
 const d=await repeatRpc('repeat_report',{p_store:r.store||null,p_search:r.search,p_min:Number(r.min)||2,p_offset:r.offset,p_limit:50});
 if(!d){live();$('#content').innerHTML=`<div class="card"><div class="note warning">Fitur Selisih Berulang belum aktif. Jalankan SQL <b>202612090049_selisih_berulang.sql</b> di Supabase SQL Editor, lalu Refresh.</div></div>`;return}
 r.data=d;const sm=d.summary||{},rows=d.items||[];const showVal=isAdmin()&&!!state.hpp;
 if(showVal)try{await hppAmbil(rows.map(x=>x.name))}catch(ex){hppTutup(ex)}
 const nilaiUlang=x=>{const c=hppMap.get(x.name);return c==null?'—':rp((x.history||[]).reduce((t,h)=>t+Math.abs(Number(h.diff)||0),0)*c)};
 const key=x=>x.store_code+'|'+x.sku;
 live();$('#content').innerHTML=`<div class="card track-filter-card">
  <div class="card-head"><div><h3>Item Selisih Berulang</h3><p class="muted small">Item yang selisih di lebih dari satu SO APPROVED. Riwayat tetap tersimpan walau detail SO sudah dibersihkan (sejak SQL 049).</p></div>${btn('⤓ Export CSV Riwayat','repeat-csv','dark')}</div>
  <div class="track-filter-grid">
   <label>Toko${state.me.role==='store'?`<div class="track-readonly">${escapeHTML(labelStore(r.store))}</div>`:`<select id="repStore" class="input select">${storeOptions(r.store,true)}</select>`}</label>
   <label>Cari Nama Item<input class="input" id="repSearch" maxlength="120" placeholder="Nama item / ukuran" value="${escapeHTML(r.search)}"/></label>
   <label>Minimal Selisih<select id="repMin" class="input select">${[2,3,4,5].map(k=>`<option value="${k}" ${Number(r.min)===k?'selected':''}>${k}× atau lebih</option>`).join('')}</select></label>
  </div>
  <div class="row track-actions">${btn('Terapkan Filter','repeat-apply','primary')}${btn('Reset Filter','repeat-reset','outline')}</div>
 </div>
 <div class="mini-row"><div class="mini o"><small>Item Berulang</small><b>${n(sm.items)}</b></div><div class="mini g"><small>Toko</small><b>${n(sm.stores)}</b></div><div class="mini o"><small>Total Kejadian Selisih</small><b>${n(sm.occurrences)}</b></div><div class="mini g"><small>Total |Selisih| Qty</small><b>${n(sm.abs_qty)}</b></div></div>
 <div class="card"><div class="card-head"><h3>Daftar Item</h3><span class="muted small">${n(d.total_filtered)} item · 50 per halaman</span></div>
 <div class="tablewrap"><table class="repeat-table"><thead><tr><th>Toko</th><th>Nama Item</th><th>Kategori</th><th class="num">Jumlah Selisih</th><th>SO Pertama</th><th>SO Terakhir</th><th class="num">Net Qty</th>${showVal?'<th class="num">Nilai |Selisih|</th>':''}<th>Catatan Terakhir</th><th></th></tr></thead><tbody>
 ${rows.map(x=>{const h0=(x.history||[])[0]||{};const lastNote=(x.history||[]).find(h=>h.repeat_note);const open=r.open.has(key(x));
  return `<tr><td>${escapeHTML(x.store_name||x.store_code)}</td><td class="track-name"><b>${escapeHTML(x.name)}</b></td><td>${escapeHTML(x.category||'—')}</td><td class="num"><span class="repeat-badge">${n(x.count)}×</span></td><td>${fmtDate(x.first_date)}</td><td>${fmtDate(x.last_date)}<br><small class="muted">PIC ${escapeHTML(h0.pic||'—')}</small></td><td class="num">${repeatSigned(x.net_qty)}</td>${showVal?`<td class="num">${nilaiUlang(x)}</td>`:''}<td>${lastNote?escapeHTML(lastNote.repeat_note):'<span class="muted">Belum ada</span>'}</td><td>${btn(open?'Tutup':'Riwayat','repeat-open','outline',{k:key(x)})}</td></tr>
  ${open?`<tr class="repeat-row"><td colspan="${showVal?10:9}"><div class="repeat-box">${repeatHistHTML(x.history)}</div></td></tr>`:''}`}).join('')||`<tr><td colspan="${showVal?10:9}" class="empty">Belum ada item yang selisih berulang sesuai filter.</td></tr>`}
 </tbody></table></div>
 <div class="pager"><span class="small muted">${n(d.total_filtered?r.offset+1:0)}–${n(Math.min(r.offset+50,d.total_filtered))} dari ${n(d.total_filtered)} item</span><div class="row">${btn('← Sebelumnya','repeat-prev','outline')}${btn('Berikutnya →','repeat-next','outline')}</div></div>
 <p class="small muted">PIC SO = pengguna yang memulai SO. "Input/Edit Terakhir" = pengguna terakhir yang menyimpan baris item. Riwayat dicatat otomatis saat SO di-Approve. SO yang sudah dibersihkan sebelum SQL 049 tidak bisa direkonstruksi.</p></div>`;
}
ACT['repeat-apply']=async()=>{const r=state.repeat;if($('#repStore'))r.store=$('#repStore').value;r.search=$('#repSearch')?.value.trim()||'';r.min=Number($('#repMin')?.value)||2;r.offset=0;r.open=new Set();await showRepeat()};
ACT['repeat-reset']=async()=>{const r=state.repeat;Object.assign(r,{search:'',min:2,offset:0,open:new Set()});if(state.me.role!=='store')r.store='';await showRepeat()};
ACT['repeat-open']=async el=>{const r=state.repeat;const k=el.dataset.k;r.open.has(k)?r.open.delete(k):r.open.add(k);await showRepeat()};
ACT['repeat-prev']=async()=>{const r=state.repeat;r.offset=Math.max(0,r.offset-50);r.open=new Set();await showRepeat()};
ACT['repeat-next']=async()=>{const r=state.repeat;if(r.offset+50>=Number(r.data?.total_filtered||0))return;r.offset+=50;r.open=new Set();await showRepeat()};
ACT['repeat-csv']=async()=>{
 const r=state.repeat;const all=[];
 for(let off=0;off<10000;off+=200){
  const d=await repeatRpc('repeat_report',{p_store:r.store||null,p_search:r.search,p_min:Number(r.min)||2,p_offset:off,p_limit:200});
  if(!d)throw Error('Jalankan SQL 049 terlebih dahulu.');
  all.push(...(d.items||[]));if(off+200>=Number(d.total_filtered||0))break;
 }
 if(!all.length)throw Error('Tidak ada data untuk diekspor.');
 const head=['TOKO','NAMA_ITEM','KATEGORI','JUMLAH_SELISIH','TANGGAL_SO','TIPE_SO','PIC_SO','TIM','INPUT_EDIT_TERAKHIR','APPROVE_SPV','SISTEM','AKTUAL','SELISIH','ALASAN_SELISIH','CATATAN_SELISIH_BERULANG','CATATAN_OLEH','CATATAN_WAKTU'];
 const rows=[];
 for(const x of all)for(const h of (x.history||[]))rows.push([x.store_name||x.store_code,x.name,x.category,x.count,h.so_date,h.so_type,h.pic,h.team,h.counter,h.approved_by,h.system,h.actual,h.diff,h.reason,h.repeat_note,h.repeat_note_by,h.repeat_note_at?trackDateTime(h.repeat_note_at):'']);
 const csv='﻿'+[head,...rows].map(row=>row.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n');
 baSaveFile(csv,`SELISIH_BERULANG_${iso(new Date())}.csv`,'text/csv;charset=utf-8');
 toast(`CSV diunduh: ${n(all.length)} item, ${n(rows.length)} baris riwayat.`);
};

/* ---------- Export & Pembersihan Database ---------- */
const KEYS_EXPORT=['SO_NO','STORE','TANGGAL','TIPE','NAME_VARIANT','CATEGORY','TEAM','SYSTEM_AT_START','DISPLAY','REJECT','RAK_UTAMA','RAK_CADANGAN','ACTUAL','ADJUSTMENT','UNIT_COST','REASON'];
async function exportCombined(items,opts={}){
 const lines=[];
 for(const it of items){
  const vals=await rpc('export',{p_cycle:it.id});
  for(const x of vals)lines.push([it.no,it.store,it.date,it.type,x.NAME_VARIANT,x.CATEGORY,x.TEAM,x.SYSTEM_AT_START,x.DISPLAY,x.REJECT,x.RAK_UTAMA,x.RAK_CADANGAN,x.ACTUAL,x.ADJUSTMENT,isAdmin()?x.UNIT_COST:'',x.REASON]);
 }
 if(!lines.length)throw Error('Tidak ada item untuk diekspor.');
 const text='﻿'+[KEYS_EXPORT,...lines].map(row=>row.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n');
 const blob=new Blob([text],{type:'text/csv;charset=utf-8'});const u=URL.createObjectURL(blob),a=document.createElement('a');
 const pre=opts.draft?'DRAFT_':'';
 a.href=u;a.download=pre+(items.length===1?`${String(items[0].no||'SO')}_${String(items[0].store||'').replace(/\s+/g,'_')}.csv`:`HASIL_SO_${iso(new Date())}_${items.length}SO.csv`);
 a.click();setTimeout(()=>URL.revokeObjectURL(u),2000);
 // Export draft (Validasi) tidak menandai SO; hanya export final yang dicatat sebagai sudah diexport.
 if(!opts.draft)await rpc('mark_exported',{p_cycles:items.map(i=>i.id)});
 return lines.length;
}
// v83: SO yang dimulai tanpa jadwal tidak punya tanggal rencana; dipakai tanggal mulainya.
const soDate=r=>r.planned_date||(r.started_at||'').slice(0,10);
const exportItem=r=>({id:r.id,no:r.no,store:r.store_name,date:soDate(r),type:r.so_type});
async function showExport(){
 const live=viewTicket();
 const x=state.exp;
 // v88: SO yang tanggal jadwalnya beberapa hari ke depan tetapi sudah Approved tetap tampil.
 const [from,akhir]=rangeBounds(x.range),to=['d30','d90'].includes(x.range.kind)?iso(new Date(Date.now()+7*864e5)):akhir;
 const [raw,stats,links]=await Promise.all([listSO({store:x.store,from,to}),rpc('db_stats'),driveLinks(x.store||null,from,to)]);
 const inR=r=>(!from||soDate(r)>=from)&&(!to||soDate(r)<=to);
 const rows=assignNo(raw).filter(r=>r.status==='APPROVED'&&inR(r));
 x.rows=rows;
 x.sel=new Set([...x.sel].filter(id=>rows.some(r=>r.id===id&&!r.archived)));
 const openCnt=rows.filter(r=>!r.archived).length;
 // Folder per bulan (berdasarkan tanggal SO), terbaru di atas. Status folder diingat di state.exp.months.
 const mLabel=k=>{if(k==='0000-00')return 'Tanpa tanggal';const [y,m]=k.split('-');return new Date(+y,+m-1,1).toLocaleDateString('id-ID',{month:'long',year:'numeric'})};
 const months=new Map();
 for(const r of rows){const k=soDate(r).slice(0,7)||'0000-00';if(!months.has(k))months.set(k,[]);months.get(k).push(r)}
 const expRowHTML=r=>`<tr>
    <td>${r.archived?'':`<input type="checkbox" data-change="exp-chk" value="${r.id}" ${x.sel.has(r.id)?'checked':''}/>`}</td>
    <td><b class="mono">${escapeHTML(r.no)}</b></td><td>${escapeHTML(r.store_name)}</td><td>${fmtDate(soDate(r))}</td><td>${r.so_type==='PARTIAL'?'PARTIAL':'GRAND'}</td>
    <td class="num">${n(r.scope_count)}</td><td class="num">${n(r.tally)}</td><td class="num">${n(r.variance)}</td>
    <td>${r.archived?chip('APPROVED','Dibersihkan'):chip('APPROVED')}${driveBadge(links[r.id],r)}</td>
    <td class="actions">${isAdmin()?btn('Hapus Permanen','so-hard-del','danger',{id:r.id}):''}${btn('Ringkasan','so-sum','outline sm',{id:r.id,from:'export'})}${r.archived?'':canManage()?btn('Bersihkan','exp-archive','danger',{id:r.id}):''}</td></tr>`;
 const mFolders=[...months.keys()].sort().reverse().map(k=>{const g=months.get(k);const left=g.filter(r=>!r.archived).length;const isOpen=(x.months||{})[k]!==false;
   return `<details class="card store-folder month-folder" data-mkey="${k}"${isOpen?' open':''}><summary><span class="sf-name">${mLabel(k)}</span><span class="sf-meta">${n(g.length)} SO · ${n(left)} belum dibersihkan</span></summary>
   <div class="tablewrap"><table><thead><tr><th></th><th>SO</th><th>Store</th><th>Tanggal</th><th>Tipe</th><th class="num">Item</th><th class="num">Tally</th><th class="num">Selisih</th><th>Status</th><th>Action</th></tr></thead><tbody>${g.map(expRowHTML).join('')}</tbody></table></div></details>`}).join('');
 live();$('#content').innerHTML=`<div class="db-grid">
   <div class="db-tile"><small>Baris detail item aktif</small><b>${n(stats.active_lines)}</b><span>Sumber beban database</span></div>
   <div class="db-tile"><small>SO terbuka (belum diarsipkan)</small><b>${n(stats.open_cycles)}</b><span>Termasuk yang masih berjalan</span></div>
   <div class="db-tile"><small>SO sudah dibersihkan</small><b>${n(stats.archived_cycles)}</b><span>Ringkasan tetap tampil di Dashboard</span></div>
   <div class="db-tile"><small>Ukuran detail SO</small><b>${bytes(stats.lines_bytes)}</b><span>Total modul SO ${bytes(stats.total_bytes)}</span></div>
 </div>
 <div class="card filter-card">
  <div class="filters"><select class="input select" data-change="exp-store">${storeOptions(x.store,true)}</select>${rangeControlHTML('exp',x.range)}</div>
  <div class="pills"><span class="pill-stat">APPROVED belum dibersihkan · ${n(openCnt)}</span><span class="pill-stat ok">Sudah dibersihkan · ${n(rows.length-openCnt)}</span></div>
 </div>
 <div class="note info">☁ <b>Otomatis:</b> bila Arsip Google Drive aktif, SO APPROVED diupload ke Drive (Tahun/Bulan/Toko), diverifikasi, lalu detailnya <b>langsung dibersihkan sendiri</b>, termasuk SO yang punya selisih atau BA-nya belum selesai. BA dan daftar item tetap bisa dibuka lewat <b>Ringkasan</b>. Cara manual tetap bisa:</div>
 <div class="note info">Alur aman: <b>1)</b> pilih SO → <b>2)</b> Export CSV → <b>3)</b> simpan file ke Drive → <b>4)</b> Bersihkan. Pembersihan memindahkan detail Item ke arsip ringkas; ringkasan selisih dan nilai tetap dipakai Dashboard.</div>
 <div class="card">
  <div class="bulkbar"><button class="btn outline" data-act="exp-all">Pilih semua</button><button class="btn outline" data-act="exp-none">Kosongkan</button>
   <button class="btn dark" data-act="exp-bulk-csv">⤓ Export CSV terpilih</button>${canManage()?'<button class="btn danger" data-act="exp-bulk-clean">Export & bersihkan terpilih</button>':''}
   <span class="muted small" id="expSelCount">${n(x.sel.size)} dipilih</span></div>
 </div>
 ${mFolders||'<div class="card empty">Belum ada SO APPROVED pada filter ini.</div>'}
`;
}
CHG['exp-store']=async()=>{state.exp.store=$('.filter-card select[data-change="exp-store"]').value;state.exp.sel=new Set();await showExport()};
CHG['exp-chk']=el=>{const x=state.exp;el.checked?x.sel.add(el.value):x.sel.delete(el.value);const l=$('#expSelCount');if(l)l.textContent=`${n(x.sel.size)} dipilih`};
ACT['exp-all']=async()=>{const x=state.exp;x.sel=new Set(x.rows.filter(r=>!r.archived).map(r=>r.id));await showExport()};
ACT['exp-none']=async()=>{state.exp.sel=new Set();await showExport()};
const selectedItems=()=>{const x=state.exp;const items=x.rows.filter(r=>x.sel.has(r.id)&&!r.archived).map(exportItem);if(!items.length)throw Error('Pilih minimal satu SO APPROVED yang belum dibersihkan.');return items};
ACT['exp-bulk-csv']=async()=>{const k=await exportCombined(selectedItems());toast(`CSV gabungan diunduh: ${n(k)} baris.`)};
ACT['exp-bulk-clean']=async()=>{
 const items=selectedItems();
 if(!confirm(`Export ${items.length} SO lalu hapus detail item-nya dari database?\n\nPastikan file CSV sudah tersimpan di Drive. Ringkasan tetap tampil di Dashboard.`))return;
 const k=await exportCombined(items);
 const out=await rpc('archive_cycles',{p_cycles:items.map(i=>i.id)});
 toast(`CSV ${n(k)} baris diunduh. ${n(out.archived)} SO dibersihkan (${n(out.archived_skus)} item).`);
 state.exp.sel=new Set();await refreshDashboard();await render();
};
ACT['exp-archive']=async el=>{
 if(!confirm('Pastikan CSV sudah di-export dan tersimpan di Drive. Detail item SO ini dipindahkan ke arsip ringkas (ringkasan, BA, dan riwayat item tetap bisa dibuka). Lanjutkan?'))return;
 const out=await rpc('archive_cycles',{p_cycles:[el.dataset.id]});toast(`SO dibersihkan: ${n(out.archived_skus)} item`);
 await refreshDashboard();await render();
};

/* ---------- Upload Inventory (tanpa kunci: system SO aktif ikut diperbarui) ---------- */
async function showUpload(){
 const live=viewTicket();
 const s=current();
 live();$('#content').innerHTML=`<div class="card">
  <div class="card-head"><div><h3>Upload Inventory</h3><p class="muted small">File CSV mengganti inventory aktif toko. Inventory tidak dikunci: system qty SO yang sedang berjalan (COUNTING/RECOUNT) ikut diperbarui. SO yang sudah SUBMITTED dikunci.</p></div>
   ${canManage()?`<select class="input select" data-change="up-store">${storeOptions(state.store,false)}</select>`:`<span class="chip blue"><i></i>${escapeHTML(labelStore(state.store))}</span>`}</div>
  ${isAdmin()?'<div class="note info">Nilai rupiah dihitung dari HPP di menu Nilai HPP, bukan dari kolom Cost di file ini.</div>':''}
  <label class="dropzone"><b>⬆ Pilih File CSV Inventory Summary</b><small>Name - Variant, Category, Ending. Pencocokan inventory menggunakan Nama Item. Kolom SKU di file tidak diperlukan. Cost dan Harga Retail opsional.</small><input type="file" id="fileInput" accept=".csv,text/csv" data-change="file-pick"/></label>
  <div id="fileInfo" class="small muted">Belum ada file dipilih.</div>
  <div id="retailPreview"></div>
  <div class="row">${btn('Upload & Ganti Inventory','do-upload','primary')}${isAdmin()&&g54Available&&Number(s?.inventory_count)>0?btn('🗑 Kosongkan Inventory Toko Ini','g54-inv-clear','danger',{code:state.store,name:labelStore(state.store),count:s.inventory_count}):''}</div>
  <p class="footerhint">Inventory aktif sekarang: ${n(s?.inventory_count||0)} item. Satu file harus berisi semua kategori toko, karena setiap upload mengganti semua inventory. Maksimal 10.000 item per file. Baris Ending negatif dilewati otomatis.</p>
 </div>
 <div id="nbStore"></div>
 <div class="card" id="uploadHistory"></div>`;
 nbStoreCard().catch(()=>{});
 upRows=[];upCheck=null;upConflicts=[];
 loadUploadHistory().catch(()=>{});
}
CHG['up-store']=async el=>{state.store=el.value;await refreshDashboard();await render()};
CHG['file-pick']=async el=>{
 try{
  upRows=[];upCheck=null;upConflicts=[];
  const file=el.files[0];if(!file)return;
  if(file.size>10*1024*1024)throw Error('File lebih dari 10 MB. Jangan dipecah, karena setiap upload mengganti semua inventory toko. Hapus kolom yang tidak dipakai, sisakan nama item, kategori, stok akhir, dan harga.');
  upRows=importRows(await file.text());
  if(!upRows.length)throw Error('Tidak ada item valid dengan Ending >= 0.');
  if($('#fileInfo'))$('#fileInfo').textContent=`Memvalidasi ${n(upRows.length)} Nama Item...`;
  const store=state.store,[check,cats]=await Promise.all([rpc('upload_check',{p_store:store,p_rows:upRows}),rpc('categories',{p_store:store}).catch(()=>[])]);
  upCheck=check;const inFile=new Set(upRows.map(x=>x.category));
  upRows.lostCats=cats.map(c=>c.category).filter(c=>String(c||'').trim()&&!inFile.has(c)); // v63
  renderRetailPreview(upRows,upCheck);
  if($('#fileInfo'))$('#fileInfo').textContent=`Siap: ${n(upCheck.total)} item unik | identitas berdasarkan Nama Item${upRows.deduplicated?` | ${n(upRows.deduplicated)} duplikat aman dirapikan`:''}${upRows.skipped?` | ${n(upRows.skipped)} Ending negatif dilewati`:''}.`;
 }catch(ex){
  upRows=[];upCheck=null;upConflicts=ex.conflicts||[];
  if($('#retailPreview'))$('#retailPreview').innerHTML=upConflicts.length?`<div class="note warning"><b>${n(upConflicts.length)} konflik Nama Item</b> perlu diperbaiki pada file sebelum upload. Baris dengan stok positif atau metadata berbeda tidak digabung otomatis. ${btn('⤓ Unduh laporan konflik CSV','up-conflicts-csv','outline')}</div><div class="tablewrap"><table><thead><tr><th>Nama Item</th><th>Baris</th><th>Qty</th><th>Penyebab</th></tr></thead><tbody>${upConflicts.slice(0,30).map(c=>`<tr><td>${escapeHTML(c.name)}</td><td>${c.firstLine}, ${c.nextLine}</td><td>${n(c.firstQty)} / ${n(c.nextQty)}</td><td>${escapeHTML(c.reason)}</td></tr>`).join('')}</tbody></table></div>`:'';
  if($('#fileInfo'))$('#fileInfo').textContent=ex.message;toast(ex.message,true);
 }
};
ACT['up-dedupe-csv']=()=>{
 if(!upRows.dedupeDetails?.length)return;
 const head=['Nama Item','Baris Dipertahankan','Baris Diabaikan','Alasan'];
 const rows=upRows.dedupeDetails.map(d=>[d.name,d.keptLine,d.removedLine,d.reason]);
 const csv='\uFEFF'+[head,...rows].map(r=>r.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n');
 baSaveFile(csv,`DUPLIKAT_NOL_DIRAPIKAN_${iso(new Date())}.csv`,'text/csv;charset=utf-8');
};
ACT['up-conflicts-csv']=()=>{
 if(!upConflicts.length)return;
 const h=['Nama Item','Baris Awal','Baris Duplikat','Qty Awal','Qty Duplikat','Kategori Awal','Kategori Duplikat','HPP Awal','HPP Duplikat','Retail Awal','Retail Duplikat','Penyebab'];
 const data=upConflicts.map(c=>[c.name,c.firstLine,c.nextLine,c.firstQty,c.nextQty,c.firstCategory,c.nextCategory,c.firstCost,c.nextCost,c.firstRetail,c.nextRetail,c.reason]);
 if(!isAdmin())for(const b of [h,...data])b.splice(7,4); // kolom HPP dan harga hanya untuk Master
 const csv='\uFEFF'+[h,...data].map(row=>row.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n');
 baSaveFile(csv,`KONFLIK_NAMA_ITEM_${iso(new Date())}.csv`,'text/csv;charset=utf-8');
};
ACT['do-upload']=async()=>{
 if(!upRows.length||!upCheck)throw Error('Pilih file dan tunggu validasi inventory selesai.');
 const msg=`Ganti SEMUA inventory aktif ${labelStore(state.store)} dengan ${n(upRows.length)} item berdasarkan Nama Item?\n\n`+
 `Counting yang belum submit akan disinkronkan berdasarkan Nama Item. Pastikan nama konsisten dan backup database dahulu.`;
 if(!confirm(msg))return;
 const out=await rpc('upload',{p_store:state.store,p_rows:upRows});
 toast(`Upload berhasil: ${n(out.sku_count)} item; ${n(out.synced_lines||0)} baris SO disinkronkan.`);
 upRows=[];upCheck=null;upConflicts=[];await refreshDashboard();await render();
};
function renderRetailPreview(rows,check){
 const box=$('#retailPreview');if(!box)return;
 const zero=rows.filter(x=>x.retail===0).length;
 const safeDedup=rows.deduplicated?`<div class="note info"><b>${n(rows.deduplicated)} baris duplikat stok 0 telah dirapikan otomatis.</b> Tidak ada stok yang dijumlahkan atau dikurangi. ${btn('⤓ Unduh daftar duplikat yang dirapikan','up-dedupe-csv','outline')}<p class="small">Contoh: ${escapeHTML(rows.dedupeDetails.slice(0,5).map(d=>d.name).join(', '))}${rows.deduplicated>5?' …':''}</p></div>`:'';
 const minus=rows.skippedNames?.length?`<div class="note warning"><b>${n(rows.skippedNames.length)} item stoknya minus di Moka, jadi tidak ikut di-upload dan tidak akan terbaca di SO.</b> Perbaiki stoknya di Moka lalu ekspor ulang.<p class="small">${escapeHTML(rows.skippedNames.slice(0,15).join(', '))}${rows.skippedNames.length>15?' …':''}</p></div>`:'';
 const lost=rows.lostCats?.length?`<div class="note warning"><b>${n(rows.lostCats.length)} kategori yang sekarang ada di aplikasi tidak ada di file ini.</b> Upload mengganti semua inventory toko, jadi kategori ini akan hilang dari pilihan jadwal SO. Pastikan ekspor Moka memakai semua kategori.<p class="small">${escapeHTML(rows.lostCats.slice(0,20).join(', '))}${rows.lostCats.length>20?' …':''}</p></div>`:'';
 box.innerHTML=`${lost}${minus}${safeDedup}<div class="db-grid"><div class="mini"><small>Total Item</small><b>${n(rows.length)}</b></div><div class="mini"><small>Kategori</small><b>${n(new Set(rows.map(x=>x.category).filter(c=>String(c||'').trim())).size)}</b></div><div class="mini"><small>Nama unik</small><b>${n(check?.total||rows.length)}</b></div>${isAdmin()?`<div class="mini"><small>Harga retail 0</small><b>${n(zero)}</b></div>`:''}</div>
 <div class="note info">Pencocokan, cakupan, dan hasil SO menggunakan <b>Nama Item</b>. Pastikan nama produk konsisten antarpengunggahan.</div>
 <div class="tablewrap"><table><thead><tr><th>Nama Item</th><th>Category</th><th class="num">Ending</th>${isAdmin()?'<th class="num">Harga Retail</th>':''}</tr></thead><tbody>${rows.slice(0,80).map(x=>`<tr><td>${escapeHTML(x.name)}</td><td>${escapeHTML(x.category)}</td><td class="num">${n(x.ending)}</td>${isAdmin()?`<td class="num">${n(x.retail)}</td>`:''}</tr>`).join('')}</tbody></table></div><p class="small muted">Menampilkan 80 baris pertama dari ${n(rows.length)} item.</p>`;
}

async function loadUploadHistory(){
 const box=$('#uploadHistory');if(!box)return;
 const all=isAdmin();
 if(!all&&!state.store)return;
 const rows=await rpc('upload_history',all?{p_store:null,p_limit:200}:{p_store:state.store,p_limit:20});
 const title=all?'Riwayat Upload Semua Toko':`Riwayat Upload ${escapeHTML(labelStore(state.store))}`;
 const line=r=>`<tr><td>${escapeHTML(new Date(r.uploaded_at).toLocaleString('id-ID'))}</td>${all?`<td><b>${escapeHTML(r.store_name)}</b><br><small class="mono muted">${escapeHTML(r.store_code)}</small></td><td>${escapeHTML(r.area||'—')}</td>`:''}<td class="num">${n(r.sku_count)}</td><td>${escapeHTML(r.uploaded_by||'-')}</td></tr>`;
 box.innerHTML=`<h3 class="heading">${title}</h3>${rows.length?`<div class="tablewrap"><table><thead><tr><th>Waktu</th>${all?'<th>Toko</th><th>Area</th>':''}<th class="num">Item</th><th>Diupload oleh</th></tr></thead><tbody>${rows.map(line).join('')}</tbody></table></div>`:'<div class="empty">Belum ada riwayat upload.</div>'}`;
}

/* ---------- v85: Nilai HPP (hanya akun berizin HPP) ----------
   HPP disimpan di tabel server tersendiri dan hanya dikirim ke akun berizin. Di aplikasi hanya ada di memori tab:
   tidak ke localStorage, tidak ke cache, dan tidak ikut ke CSV/HTML/PDF Berita Acara maupun Export SO. */
state.hpp=null;
let hppMap=new Map(),hppFile=null;
const hppView={store:'',search:'',filter:'ALL',offset:0,total:0};
function hppHapus(){nilaiD={key:'',at:0,data:null,err:''};for(const k of [...awetCache.keys()])if(k.includes('hpp_dash|'))awetCache.delete(k);state.hpp=null;hppMap=new Map();hppFile=null;Object.assign(hppView,{store:'',search:'',filter:'ALL',offset:0,total:0})}
const hppTutup=ex=>{if(ex?.code!=='42501')return false;hppHapus();$$('.hpp-tag').forEach(e=>e.remove());$$('.hpp-ada').forEach(e=>e.classList.remove('hpp-ada'));const b=$('#hppBox');if(b)b.innerHTML='';updateNav();return true};
async function hppInit(){
 const me=state.me;if(!me||me.role!=='admin')return;
 try{const d=await silently(()=>rpc('hpp_status'));if(state.me!==me)return;state.hpp=d?.akses?d:null;if(state.hpp)updateNav()}
 catch(ex){if(!state.online&&ex.code)state.online=true}
}
CHG['hpp-izin']=async el=>{
 const on=el.checked;
 try{await rpc('hpp_akses_set',{p_user:el.dataset.id,p_on:on})}catch(ex){el.checked=!on;throw ex}
 toast(on?'Akun ini sekarang bisa melihat dan mengunggah HPP.':'Izin HPP akun ini dicabut.');
 if(el.dataset.id===state.me.id){hppHapus();await hppInit();updateNav()}
};
// v87: HPP tidak ditampilkan per item. Yang tampil hanya totalnya (Validasi, Ringkasan SO, BA) dan daftar di menu Nilai HPP.
async function hppAmbil(names){
 const kurang=[...new Set(names)].filter(x=>!hppMap.has(x)),map=hppMap;
 for(let i=0;i<kurang.length;i+=10000){const part=kurang.slice(i,i+10000),d=await silently(()=>rpc('hpp_get',{p_names:part}));part.forEach(x=>map.set(x,d[x]??null))}
}
const hppMini=(cls,l,v,s='')=>`<div class="mini ${cls}"><small>${l}</small><b>${v}</b><span>${s}</span></div>`;
const hppKet=t=>`<p class="small muted hpp-ket">🔒 Hanya terlihat oleh akun Master. Memakai HPP terbaru di menu Nilai HPP.${t?` <b>${n(t)} item selisih belum punya HPP</b>, jadi belum ikut dihitung.`:''}</p>`;
let hppSeq=0;
async function hppSO(id){
 if(!state.hpp)return;
 const seq=++hppSeq;
 try{
  const d=await silently(()=>rpc('hpp_so',{p_cycle:id})),box=$('#hppBox');
  if(seq!==hppSeq||!box||!d.item||!state.hpp)return;
  box.innerHTML=`<div class="mini-row">${hppMini('','Nilai sistem (HPP)',rp(d.sistem))}${hppMini('','Nilai fisik (HPP)',rp(d.fisik))}${hppMini('r','Kurang (HPP)',rp(-d.kurang))}${hppMini('g','Lebih (HPP)',rp(d.lebih,true))}${hppMini('o','Net selisih (HPP)',rp(d.lebih-d.kurang,true))}</div>${hppKet(d.tanpa_selisih)}`;
 }catch(ex){hppTutup(ex)}
}
// BA dihitung dari isi BA yang tampil, jadi tetap benar walau detail SO sudah dibersihkan.
async function hppBA(h,lines,grand,total){
 if(!state.hpp||!lines.length)return;
 const seq=++hppSeq;
 // BA Partial di layar dibatasi 300 item, jadi nilainya dihitung dari isi BA lengkap.
 try{if(lines.length<total)lines=(await silently(()=>baIsi([h.id]))).docs[0]?.semua||lines;await hppAmbil(lines.map(l=>l.item_name))}catch(ex){if(!hppTutup(ex))$$('.hpp-tag').forEach(e=>e.remove());return}
 const box=$('#hppBox');if(seq!==hppSeq||!box||!state.hpp)return;
 let kurang=0,lebih=0,sistem=0,tanpa=0,ada=0;
 for(const l of lines){const c=hppMap.get(l.item_name),d=Number(l.diff_qty)||0;if(c==null){if(d)tanpa++;continue}sistem+=l.system_qty*c;if(d)ada++;if(d<0)kurang-=d*c;else lebih+=d*c}
 const semua=lines.length>=total;
 box.innerHTML=`<div class="card hpp-card"><div class="card-head"><h3>Nilai selisih menurut HPP</h3>${semua?btn('Unduh CSV nilai HPP','hpp-ba-csv','outline'):''}</div>
  <div class="mini-row">${grand?hppMini('','Nilai sistem',rp(sistem)):''}${hppMini('r','Kurang',rp(-kurang))}${hppMini('g','Lebih',rp(lebih,true))}${hppMini('o','Net selisih',rp(lebih-kurang,true))}</div>
  ${semua?'':`<p class="small muted">Dihitung dari ${n(lines.length)} item yang tampil, dari ${n(total)} item selisih.</p>`}${hppKet(tanpa)}
  <p class="small muted">Nilai ini tidak ikut tercetak dan tidak ada di CSV atau HTML BA.</p></div>`;
 state.hppBA={h,lines};
 if(ada||!tanpa)$$('#baPrint .ba-rp').forEach(e=>{const t=document.createElement('span');t.className='hpp-tag on no-print';t.textContent=rp(e.dataset.k==='missing_value'?kurang:lebih);e.classList.add('hpp-ada');e.after(t)});
}
ACT['hpp-ba-csv']=()=>{
 const {h,lines}=state.hppBA||{};if(!lines||!state.hpp)return;
 baSaveFile(csvTeks([['No BA','Toko','Nama Item','System','Actual','Selisih','HPP','Nilai Sistem','Nilai Selisih','Alasan'],...lines.map(l=>{const c=hppMap.get(l.item_name),d=Number(l.diff_qty)||0;return [h.ba_no,h.store_name,l.item_name,Number(l.system_qty),Number(l.actual_qty),d,c??'',c==null?'':l.system_qty*c,c==null?'':d*c,l.reason||'']})]),`RAHASIA_NILAI_HPP_${String(h.ba_no).replace(/[^\w-]+/g,'-')}.csv`,'text/csv;charset=utf-8');
};
async function showHpp(){
 if(!state.hpp)throw Error('Menu ini hanya untuk akun yang diberi izin HPP oleh Admin.');
 const live=viewTicket();let toko;
 try{[state.hpp,toko]=await Promise.all([rpc('hpp_status'),rpc('hpp_toko')]);if(!state.hpp?.akses)throw Object.assign(Error('Izin HPP akun ini sudah dicabut.'),{code:'42501'})}
 catch(ex){hppTutup(ex);throw ex}
 live();const s=state.hpp,sum=k=>toko.reduce((a,x)=>a+Number(x[k]),0);
 if(!toko.some(x=>x.code===hppView.store))hppView.store=toko.some(x=>x.code===state.store&&x.item)?state.store:toko.find(x=>x.item)?.code||toko[0]?.code||'';
 hppFile=null;
 $('#content').innerHTML=`<div class="card"><div class="card-head"><div><h3>File HPP</h3><p class="small muted">${s.total?`${n(s.total)} item punya HPP · diperbarui ${fmtDT(s.updated_at)}`:'Belum ada HPP. Unggah file Item Library dari Moka.'}</p></div></div>
  <label class="dropzone"><b>⬆ Pilih file Item Library (CSV)</b><small>Kolom yang dibaca: Items Name, SKU, dan Cost Amount. Item dengan HPP kosong atau 0 dilewati, HPP lama tidak dihapus.</small><input type="file" id="hppInput" accept=".csv,text/csv" data-change="hpp-file"/></label>
  <div id="hppInfo" class="small muted">Belum ada file dipilih.</div><div class="row" id="hppSimpan"></div></div>
 ${s.total?`<div class="card"><div class="card-head"><h3>Nilai persediaan per toko</h3><b>${rp(sum('nilai'))}</b></div><p class="small muted">Stok sistem di inventory terakhir × HPP.</p>
  <div class="tablewrap"><table><thead><tr><th>Toko</th><th class="num">Item</th><th class="num">Stok</th><th class="num">Nilai HPP</th><th class="num">Ada stok, belum ada HPP</th><th></th></tr></thead><tbody>${toko.map(x=>`<tr><td><b>${escapeHTML(x.name)}</b><br><small class="muted">${escapeHTML(x.area||'')}</small></td><td class="num">${n(x.item)}</td><td class="num">${n(x.qty)}</td><td class="num"><b>${rp(x.nilai)}</b></td><td class="num">${Number(x.tanpa_stok)?`<button class="link-btn" data-act="hpp-toko" data-v="${escapeHTML(x.code)}" data-f="KOSONG">${n(x.tanpa_stok)}</button>`:'0'}</td><td>${x.item?`<button class="btn outline sm" data-act="hpp-toko" data-v="${escapeHTML(x.code)}" data-f="ALL">Lihat item</button>`:''}</td></tr>`).join('')||'<tr><td colspan="6" class="empty">Belum ada toko.</td></tr>'}</tbody></table></div></div>
 <div class="card" id="hppItems"></div>`:''}`;
 if(s.total&&hppView.store)await hppDaftar();
}
async function hppDaftar(){
 const v=hppView,box=$('#hppItems');if(!box)return;const key=JSON.stringify([v.store,v.search,v.filter,v.offset]);
 const d=await rpc('hpp_items',{p_store:v.store,p_search:v.search,p_filter:v.filter,p_offset:v.offset,p_limit:50}).catch(ex=>{hppTutup(ex);throw ex});
 if(!box.isConnected||key!==JSON.stringify([v.store,v.search,v.filter,v.offset]))return;v.total=d.total;
 box.innerHTML=`<div class="card-head"><div><h3>Nilai per item · ${escapeHTML(labelStore(v.store))}</h3><p class="small muted">${n(d.total)} item · ${rp(d.nilai)}</p></div>${btn('Unduh CSV nilai HPP','hpp-csv','outline')}</div>
  <div class="toolbar"><div class="seg">${[['ALL','Semua'],['ADA','Ada HPP'],['KOSONG','Belum ada HPP']].map(([k,l])=>`<button class="${v.filter===k?'on':''}" data-act="hpp-filter" data-v="${k}">${l}</button>`).join('')}</div>
   <input id="hppCari" class="input grow" maxlength="120" placeholder="Cari nama item" value="${escapeHTML(v.search)}"/>${btn('Cari','hpp-cari','outline')}</div>
  <div class="tablewrap"><table><thead><tr><th>Item</th><th class="num">Stok</th><th class="num">HPP</th><th class="num">Nilai</th></tr></thead><tbody>${d.items.map(x=>`<tr><td>${escapeHTML(x.name)}<br><small class="muted">${escapeHTML(x.category||'')}</small></td><td class="num">${n(x.qty)}</td><td class="num">${x.hpp==null?'<span class="muted">belum ada</span>':rp(x.hpp)}</td><td class="num"><b>${x.nilai==null?'—':rp(x.nilai)}</b></td></tr>`).join('')||'<tr><td colspan="4" class="empty">Tidak ada item.</td></tr>'}</tbody></table></div>
  <div class="pager"><span class="small muted">${n(d.total?v.offset+1:0)}–${n(Math.min(v.offset+50,d.total))} dari ${n(d.total)} item</span><div class="row">${btn('← Sebelumnya','hpp-prev','outline')}${btn('Berikutnya →','hpp-next','outline')}</div></div>`;
 $('#hppCari').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('[data-act="hpp-cari"]').click()}};
}
ACT['hpp-toko']=async el=>{Object.assign(hppView,{store:el.dataset.v,filter:el.dataset.f,search:'',offset:0});await hppDaftar();$('#hppItems')?.scrollIntoView({behavior:'smooth',block:'start'})};
ACT['hpp-filter']=async el=>{Object.assign(hppView,{filter:el.dataset.v,search:$('#hppCari').value.trim(),offset:0});await hppDaftar()};
ACT['hpp-cari']=async()=>{Object.assign(hppView,{search:$('#hppCari').value.trim(),offset:0});await hppDaftar()};
ACT['hpp-prev']=async()=>{if(!hppView.offset)return;hppView.offset=Math.max(0,hppView.offset-50);await hppDaftar()};
ACT['hpp-next']=async()=>{if(hppView.offset+50>=hppView.total)return;hppView.offset+=50;await hppDaftar()};
ACT['hpp-csv']=async()=>{
 const v=hppView,d=await rpc('hpp_items',{p_store:v.store,p_search:v.search,p_filter:v.filter,p_offset:0,p_limit:20000});
 baSaveFile(csvTeks([['Toko','Nama Item','Kategori','Stok','HPP','Nilai'],...d.items.map(x=>[labelStore(v.store),x.name,x.category,Number(x.qty),x.hpp??'',x.nilai??''])]),`RAHASIA_NILAI_HPP_${v.store}_${iso(new Date())}.csv`,'text/csv;charset=utf-8');
};
function hppBaca(teks){
 const rows=parseCSV(teks),head=rows.shift().map(normHead),kol=a=>a.map(normHead).map(x=>head.indexOf(x)).find(i=>i>=0)??-1;
 const cn=kol(['Items Name (Do Not Edit)','Items Name','Item Name','Name - Variant','NAME_VARIANT','Nama Item']),cc=kol(['Cost Amount','HPP','Cost','Unit Cost']),cs=kol(['SKU']);
 if(cn<0||cc<0)throw Error('File harus memuat kolom nama item (Items Name) dan HPP (Cost Amount).');
 const out=new Map();let kosong=0;
 rows.forEach((v,i)=>{
  const name=String(v[cn]||'').replace(/\s+/g,' ').trim(),teksHpp=String(v[cc]||'').trim();
  if(!name)throw Error(`Baris ${i+2}: nama item kosong.`);
  if(teksHpp&&!/^\d{1,12}([.,]\d{1,2})?$/.test(teksHpp))throw Error(`Baris ${i+2} (${name}): HPP "${teksHpp}" tidak terbaca. Tulis angka saja tanpa titik ribuan, misalnya 25000.`);
  const h=Number(teksHpp.replace(',','.')||0),k=name.toUpperCase();
  if(!h){kosong++;return}
  if(out.has(k)&&out.get(k).hpp!==h)throw Error(`Nama item "${name}" muncul dua kali dengan HPP berbeda. Perbaiki file dulu.`);
  out.set(k,{name,sku:cs>=0?String(v[cs]||'').trim():'',hpp:h});
 });
 if(!out.size)throw Error('Tidak ada item dengan HPP di file ini.');
 return{rows:[...out.values()],kosong};
}
CHG['hpp-file']=async el=>{
 hppFile=null;$('#hppSimpan').innerHTML='';const f=el.files[0];if(!f)return;
 try{
  if(f.size>20*1024*1024)throw Error('File lebih dari 20 MB.');
  hppFile=hppBaca(await f.text());
  $('#hppInfo').textContent=`Siap: ${n(hppFile.rows.length)} item punya HPP. ${n(hppFile.kosong)} item HPP-nya kosong atau 0, jadi dilewati.`;
  $('#hppSimpan').innerHTML=btn('Simpan HPP','hpp-simpan','primary');
 }catch(ex){$('#hppInfo').textContent=ex.message;throw ex}
};
ACT['hpp-simpan']=async()=>{
 if(!hppFile)return;
 const d=await rpc('hpp_upload',{p_rows:hppFile.rows});hppMap=new Map();nilaiD.at=0;awetCache.clear();hppFile=null;
 toast(`HPP tersimpan: ${n(d.baru)} item baru, ${n(d.diperbarui)} diperbarui.`);await render();
};

/* ---------- Manajemen Akses (Admin) ---------- */
async function showAdmin(){
 const live=viewTicket();
 if(!isAdmin())throw Error('Akses Admin saja.');
 const [registered,pending,mapping,storeList,apprList,,hppList]=await Promise.all([rpc('users_list'),rpc('pending_users'),rpc('spv_mapping'),
  rpc('store_admin_list').catch(ex=>{if(rpcMissing(ex,'store_admin_list'))return null;throw ex}),g53Rpc('grand_approvers',{}).catch(()=>null),g54Rpc('access_issues',{}).catch(()=>null),rpc('hpp_akses_list').catch(()=>null)]);
 const apprMap=new Map((apprList||[]).map(x=>[x.id,!!x.grand_approver]));
 const users=registered||[],unknown=pending||[],map=g54GroupMapping(mapping||[]);
 const spvs=users.filter(x=>x.role==='spv'&&x.active!==false);
 state.g54={users,spvs,storeList:storeList||null};
 live();$('#content').innerHTML=`<div class="card"><div class="card-head"><h3>0. Password Saya</h3><span class="muted small">${escapeHTML(state.me.email)}</span></div><p class="small muted">Ganti password akun Admin yang sedang login. Password baru berlaku untuk login berikutnya.</p><div><button class="btn primary" data-act="pass-open">Ganti password saya</button></div></div>
  ${g54IssuesHTML()}
  <div class="card">
   <div class="card-head"><h3>1. Aktivasi Akun Baru</h3><span class="muted small">${n(unknown.length)} akun menunggu</span></div>
   <p class="small muted">Admin memilih role dan toko untuk akun yang sudah terdaftar di sistem.</p>
   <div class="toolbar"><select class="input select grow" id="newUser"><option value="">Pilih akun belum aktif</option>${unknown.map(x=>`<option value="${escapeHTML(x.id)}">${escapeHTML(x.email)}</option>`).join('')}</select><select class="input select" id="newRole"><option value="store">STORE</option><option value="spv">SPV</option><option value="admin">ADMIN</option></select><select class="input select" id="newStore"><option value="">Pilih toko (khusus Store)</option>${state.stores.map(s=>`<option value="${escapeHTML(s.code)}">${escapeHTML(s.name)}</option>`).join('')}</select><input class="input grow" id="newName" maxlength="80" placeholder="Nama lengkap (opsional)"/>${btn('Aktifkan User','activate-user','primary')}</div>
  </div>
  <div class="card"><div class="card-head"><h3>2. Akun Aktif</h3><span class="muted small">${n(users.length)} akun</span></div>
   <div class="tablewrap"><table class="akun-tbl"><thead><tr><th>Nama</th><th>Email</th><th>Role</th><th>Toko</th><th>Area SPV</th>${apprList?'<th title="Boleh dipilih sebagai Approver Manager BA Grand SO">Approver Grand</th>':''}${hppList?'<th title="Khusus Master (Admin): boleh melihat semua nilai rupiah dan mengunggah HPP">Izin HPP</th>':''}<th>Status</th><th>Aksi</th></tr></thead><tbody>${users.map(x=>{const isMe=x.id===state.me?.id,off=x.active===false;return `<tr><td><div style="display:flex;gap:6px;align-items:center;min-width:260px"><input class="input" style="flex:1;min-width:0" id="uname-${escapeHTML(x.id)}" maxlength="80" value="${escapeHTML(x.full_name||'')}" placeholder="Isi nama"/><button class="btn outline sm" style="white-space:nowrap" data-act="save-user-name" data-id="${escapeHTML(x.id)}">Simpan</button></div></td><td class="mono small">${escapeHTML(x.email)}</td><td>${chip(x.role.toUpperCase(),x.role.toUpperCase())}</td><td>${g54StoreCell(x)}</td><td>${g54SpvCell(x)}</td>${apprList?`<td>${(x.role==='admin'||x.role==='spv')&&!off?`<label class="small"><input type="checkbox" data-change="g53-flag" data-id="${escapeHTML(x.id)}" ${apprMap.get(x.id)?'checked':''}/> Approver</label>`:'<span class="muted small">—</span>'}</td>`:''}${hppList?`<td>${x.role==='admin'&&(!off||hppList.includes(x.id))?`<label class="small"><input type="checkbox" data-change="hpp-izin" data-id="${escapeHTML(x.id)}" ${hppList.includes(x.id)?'checked':''}/> Lihat HPP</label>`:'<span class="muted small">—</span>'}</td>`:''}<td><span class="small" style="font-weight:700;color:${off?'#9a3412':'#047857'}">${off?'Nonaktif':'Aktif'}</span></td>
    <td>${isMe?'<span class="muted small">Akun Anda</span>':`<div style="display:flex;gap:6px;flex-wrap:wrap;min-width:250px">
      ${g54Available&&!off?`<button class="btn outline sm" data-act="g54-access" data-id="${escapeHTML(x.id)}">Ubah toko/role</button>`:''}
      <button class="btn outline sm" data-act="admin-pass" data-id="${escapeHTML(x.id)}" data-email="${escapeHTML(x.email)}" data-name="${escapeHTML(x.name||'')}">Ubah password</button>
      <button class="btn outline sm" data-act="admin-active" data-id="${escapeHTML(x.id)}" data-email="${escapeHTML(x.email)}" data-on="${off?0:1}">${off?'Aktifkan':'Nonaktifkan'}</button>
      <button class="btn danger sm" data-act="admin-delete" data-id="${escapeHTML(x.id)}" data-email="${escapeHTML(x.email)}" ${off?'':'disabled title="Nonaktifkan dulu sebelum dihapus"'}>Hapus</button>
     </div>`}</td></tr>`}).join('')||'<tr><td colspan="9" class="empty">Belum ada akun.</td></tr>'}</tbody></table></div></div>
  ${storeAdminHTML(storeList)}
  <div class="card"><div class="card-head"><h3>4. SPV Mapping per Toko</h3><span class="muted small">${n(map.filter(x=>x.spv_users.length).length)} / ${n(map.length)} toko sudah punya SPV</span></div>
   <p class="small muted">Pilih area dan SPV untuk tiap toko. ${g54Available?'Klik <b>Atur SPV</b> untuk memilih satu atau beberapa SPV; SPV lain di toko itu tidak ikut terhapus.':'Perubahan tersimpan otomatis.'} SPV hanya melihat toko yang dipetakan kepadanya.</p>
   <div class="tablewrap"><table><thead><tr><th>Toko</th><th>Area</th><th>SPV</th></tr></thead><tbody>${map.map(x=>{const areaOpts=[...new Set([...SPV_AREAS,...(x.area?[x.area]:[])])];return `<tr><td><b>${escapeHTML(x.name)}</b><br><small class="mono muted">${escapeHTML(x.code)}</small></td>
    <td><select class="input select" data-change="map-area" data-store="${escapeHTML(x.code)}"><option value="">— Pilih area —</option>${areaOpts.map(a=>`<option value="${escapeHTML(a)}" ${a===x.area?'selected':''}>${escapeHTML(a)}</option>`).join('')}</select></td>
    <td>${g54Available?g54SpvMapCell(x,spvs):`<select class="input select" data-change="map-spv" data-store="${escapeHTML(x.code)}"><option value="">— Belum ada SPV —</option>${spvs.map(s=>`<option value="${escapeHTML(s.id)}" ${s.id===x.spv_user?'selected':''}>${escapeHTML(s.name||s.email)}</option>`).join('')}</select>`}</td></tr>`}).join('')||'<tr><td colspan="3" class="empty">Belum ada toko.</td></tr>'}</tbody></table></div></div>
  ${isAdmin()?`<div class="card"><div class="card-head"><h3>5. Pembersihan Database</h3><span class="muted small">Membersihkan data sampah agar aplikasi tetap ringan</span></div>
   <p class="small muted">Tidak menghapus SO, detail SO, atau inventory aktif. Hanya menghapus rasio nol, audit lama, dan upload yang sudah tidak dipakai.</p>
   <div class="toolbar"><label class="small">Audit lebih tua dari (hari)<input class="input" id="clnAudit" type="number" min="30" value="365" style="width:110px"/></label><label class="small">Upload tak terpakai lebih tua dari (hari)<input class="input" id="clnUpload" type="number" min="1" value="30" style="width:110px"/></label>${btn('Pindai Sampah','cln-scan','outline')}${btn('Bersihkan Sekarang','cln-run','danger')}${btn('Bersihkan Draft Browser','cln-browser','dark')}</div>
   <div id="clnOut" class="note info small">Klik Pindai Sampah untuk melihat jumlah data yang bisa dibersihkan.</div></div>`:''}
  <div class="card" id="auditCard"></div>`;
 lipatKartu();
 loadAudit().then(lipatKartu).catch(()=>{});
}
// v90: di HP tiap bagian Manajemen Akses dilipat, dan yang sudah dibuka tetap terbuka saat halaman dimuat ulang.
const lipatBuka=new Set();
function lipatKartu(){
 if(innerWidth>760||state.page!=='admin')return;
 $$('#content>.card').forEach(c=>{
  const h=c.querySelector('h3');if(!h||h.dataset.act)return;
  const k=h.textContent.trim();
  c.classList.add('lipat');c.classList.toggle('buka',lipatBuka.has(k));
  h.dataset.act='lipat';h.setAttribute('role','button');h.tabIndex=0;h.setAttribute('aria-expanded',lipatBuka.has(k));
 });
}
ACT['lipat']=el=>{const c=el.closest('.card'),k=el.textContent.trim(),on=c.classList.toggle('buka');on?lipatBuka.add(k):lipatBuka.delete(k);el.setAttribute('aria-expanded',on)};
ACT['activate-user']=async()=>{
 const p_user=$('#newUser').value,p_role=$('#newRole').value,p_store=p_role==='store'?$('#newStore').value:null,p_name=($('#newName')?.value||'').trim();
 if(!p_user)throw Error('Pilih akun yang akan diaktifkan.');
 await rpc('assign_user',{p_user,p_role,p_store});
 if(p_name)await rpc('set_user_name',{p_user,p_name});
 toast('Akun aktif');await render();
};
ACT['save-user-name']=async el=>{
 const id=el.dataset.id;const v=($('#uname-'+id)?.value||'').trim();
 await rpc('set_user_name',{p_user:id,p_name:v});toast(v?'Nama tersimpan':'Nama dikosongkan (tampil email)');await render();
};
CHG['map-spv']=async el=>{await rpc('set_store_spv',{p_store:el.dataset.store,p_user:el.value||null});toast('SPV Mapping disimpan');await render()};
CHG['map-area']=async el=>{await rpc('set_store_area',{p_store:el.dataset.store,p_area:el.value||null});toast('Area toko disimpan');await render()};

/* ---------- v53: Grand dan Partial dipisah (Counting, Validasi, BA) ---------- */
const typeTabs=()=>state.typeTab||(state.typeTab={count:'GRAND',val:'GRAND',ba:'GRAND'});
const soTypeOf=r=>r?.so_type==='PARTIAL'?'PARTIAL':'GRAND';
function typeTabsHTML(key,rows){
 const cur=typeTabs()[key],g=rows.filter(r=>soTypeOf(r)==='GRAND').length,p=rows.length-g;
 return `<div class="type-tabs" role="tablist">${[['GRAND','Grand SO',g],['PARTIAL','Partial SO',p]].map(([v,l,c])=>`<button class="type-tab ${cur===v?'on':''} ${v==='GRAND'?'grand':'partial'}" data-act="type-tab" data-key="${key}" data-v="${v}" role="tab" aria-selected="${cur===v}">${l} <b>${n(c)}</b></button>`).join('')}</div>`;
}
const byTypeTab=(key,rows)=>rows.filter(r=>soTypeOf(r)===typeTabs()[key]);
ACT['type-tab']=async el=>{
 typeTabs()[el.dataset.key]=el.dataset.v;
 if(el.dataset.key==='sch')await showSchedule();
 else if(el.dataset.key==='count'){state.count.sel=new Set();await render()}
 else if(el.dataset.key==='val'){state.validation.sel=new Set();await render()}
 else if(el.dataset.key==='ba'){const b=baState();b.sel=new Set();await baLukis()}
};

/* ---------- v53: Approver Manager per Grand SO ---------- */
let g53Available=true;
async function g53Rpc(name,args){
 if(!g53Available)return null;
 try{return await rpc(name,args)}
 catch(ex){if(rpcMissing(ex,name)){g53Available=false;return null}throw ex}
}
async function fillApprover(b){
 const slot=$('#bApproverSlot');if(!slot)return;
 if(b.type!=='GRAND'){slot.innerHTML='';return}
 if(b.approverList===undefined){
  b.approverList=await g53Rpc('grand_approvers',{}).catch(()=>[]);
  if(b.mode==='edit'&&b.approverList){const m=await g53Rpc('cycle_meta',{p_cycles:[b.cycleId]}).catch(()=>null);b.approver=m?.[b.cycleId]?.approver||''}
  else b.approver=b.approver||'';
  b.approverOrig=b.mode==='edit'?b.approver:'';
 }
 if(state.builder!==b||!$('#bApproverSlot'))return;
 if(!b.approverList){slot.innerHTML='';return}
 const list=b.approverList.filter(x=>x.grand_approver);
 slot.innerHTML=`<label class="field">Approver Manager (Grand SO)<select id="bApprover" class="input" data-change="b-approver"><option value="">— Admin (umum) —</option>${list.map(x=>`<option value="${escapeHTML(x.id)}" ${x.id===b.approver?'selected':''}>${escapeHTML(x.name)} · ${escapeHTML((x.role||'').toUpperCase())}</option>`).join('')}</select>
  <small class="muted">${list.length?'Approver yang dipilih, atau Master, bisa menyetujui BA Grand SO ini sebagai Manager.':'Belum ada approver yang dipetakan. Admin memetakannya di Manajemen Akses → Akun Aktif → kolom Approver Grand.'}</small></label>`;
}
CHG['b-approver']=el=>{const b=state.builder;if(b)b.approver=el.value};
async function saveApprover(b,id){
 if(b.type!=='GRAND'||!id||!b.approverList)return;
 if((b.approver||'')===(b.approverOrig||''))return;
 try{await g53Rpc('grand_approver_set',{p_cycle:id,p_user:b.approver||null})}
 catch(e){toast('Approver Manager gagal disimpan: '+e.message,true)}
}
CHG['g53-flag']=async el=>{
 await rpc('grand_approver_flag',{p_user:el.dataset.id,p_on:el.checked});
 toast(el.checked?'Akun dipetakan sebagai Approver Grand SO.':'Akun dilepas dari Approver Grand SO.');
};

/* ---------- v58: Kunci kolom hitung per Tim / PIC ----------
   Dibagi sejak Create Schedule, bisa dipindah di Counting. Nama PIC perangkat diingat, jadi SO berikutnya
   dengan nama yang sama langsung terkunci. Akun toko yang dipilih sebagai PIC dikenali otomatis saat login.
   Server (save_pos_team) memeriksa ulang setiap angka. SO tanpa pembagian memakai "Posisi saya" seperti biasa. */
let ptAvailable=true,ptStale=false;
async function ptRpc(name,args){
 if(!ptAvailable)return null;
 try{return await rpc(name,args)}
 catch(ex){if(rpcMissing(ex,name)){ptAvailable=false;state.online=true;return null}throw ex}
}
const ptTeams=()=>state.count.pt?.teams||[];
const ptLocked=(t=ptTeams())=>!!t&&t.some(x=>x.pos?.length);
const ptOwners=(k,t=ptTeams())=>t.filter(x=>x.pos.includes(k)).map(x=>x.name);
const ptText=(t,sep=' · ')=>POS.map(([k,l])=>`${l}: ${ptOwners(k,t).join(' + ')||'semua'}`).join(sep);
const ptSame=(a,b)=>String(a||'').trim().toUpperCase()===String(b||'').trim().toUpperCase();
const ptGet=k=>{try{return localStorage.getItem(k)}catch(e){return null}};
const ptPut=(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}};
// PIC perangkat ini: pilihan di SO ini, lalu akun yang login, lalu nama yang terakhir dipakai perangkat.
function ptPic(cid){
 const t=ptTeams(),find=v=>v?t.find(x=>ptSame(x.name,v))?.name:'';
 const own=ptGet('tsiSO_pic_'+cid);
 if(own==='*'&&state.me.role!=='store')return '';
 return find(own)||t.find(x=>x.user_id&&x.user_id===state.me.id)?.name||(state.me.role==='store'?find(ptGet('tsiSO_pic')):'')||'';
}
const ptMine=(k,pic)=>!!pic&&ptOwners(k).some(x=>ptSame(x,pic));
const ptCan=(k,pic)=>!ptOwners(k).length||ptMine(k,pic)||(!pic&&state.me.role!=='store');
const ptItemTeam=(sch,pic)=>!pic||pic==='*'?'':(sch?.team_map||[]).find(t=>ptSame(t.name,pic))?.name||(ptTeams().some(t=>t.name===pic&&t.pos?.length)?'K:'+pic:'');

function ptPanelHTML(cid,pt,edit,data={},marks={}){
 if(!pt||!edit)return '';
 if(!ptLocked(pt.teams))return `<div class="card pt-panel pt-empty">${Number(pt.progress?.total)?`<div class="pt-kolom">${POS.map(([k,l])=>{const f=Number(pt.progress[k])||0,t=Number(pt.progress.total),q=gcovPct(f,t);return `<div><span><b>${l}</b><small>${n(f)}/${n(t)}</small></span>${rel([[q,q===100?'r-baik':'r-isi']])}</div>`}).join('')}</div>`:'<span class="small muted">Kolom hitung belum dibagi per tim/PIC.</span>'}${btn('🔒 Bagi kolom per tim','pt-edit','outline')}</div>`;
 const pic=ptPic(cid),g=pt.progress||{},store=state.me.role==='store';
 const who=pic||!store?`<label class="pt-me">Perangkat ini<select class="input" data-change="pt-pic">${store?'':`<option value="*" ${pic?'':'selected'}>Semua kolom (${escapeHTML(ROLE_LABEL[state.me.role])})</option>`}${pt.teams.map(t=>`<option value="${escapeHTML(t.name)}" ${t.name===pic?'selected':''}>${escapeHTML(t.name)}</option>`).join('')}</select></label>`:'';
 return `<div class="card pt-panel">
  <div class="pt-head"><b>🔒 Pembagian kolom hitung</b>${who}${btn('Atur tim','pt-edit','outline')}</div>
  ${pic||!store?'':`<div class="pt-ask"><b>Siapa yang memakai perangkat ini?</b><div class="row">${pt.teams.map(t=>`<button class="btn primary" data-act="pt-iam" data-name="${escapeHTML(t.name)}">${escapeHTML(t.name)}</button>`).join('')}</div><small>Pilih sekali saja. SO berikutnya dengan nama yang sama langsung terbuka.</small></div>`}
  ${pic&&!POS.some(([k])=>ptCan(k,pic))?`<div class="note warning pt-none"><span><b>${escapeHTML(pic)} tidak memegang kolom apa pun, jadi angkanya tidak bisa diisi.</b> ${escapeHTML(ptText(pt.teams))}. Buka Atur tim lalu nyalakan kolom untuk ${escapeHTML(pic)}.</span>${btn('Atur tim','pt-edit','primary')}</div>`:''}
  <div class="pt-tiles">${POS.map(([k,l])=>{const o=ptOwners(k,pt.teams),done=Number(g[k])||0,tot=Number(g.total)||0,fin=o.length&&o.every(x=>Object.entries(marks).some(([key,m])=>m.valid&&ptSame(key.slice(2),x)));
   return `<div class="pt-tile ${ptMine(k,pic)?'mine':''}"><div class="pt-t"><b>${l}</b><span class="small ${fin||tot&&done>=tot?'pt-ok':'muted'}">${fin?'✓ selesai · ':''}${n(done)}/${n(tot)} terisi</span></div>
    <span class="pt-who">${o.length?escapeHTML(o.join(' + ')):'Semua tim (tidak dikunci)'}</span>${rel([[fin?100:tot?100*done/tot:0,fin||tot&&done>=tot?'r-baik':'r-isi']])}</div>`}).join('')}</div>
  ${ptDoneHTML(cid,pt,data,marks)}
 </div>`;
}
async function ptPick(name){
 if(countHasDirty())await flushCountDirty();
 const cid=state.count.data.cycle_id;
 ptPut('tsiSO_pic_'+cid,name);if(name!=='*'&&state.me.role==='store')ptPut('tsiSO_pic',name);
 const sch=(state.count.cycles||[]).find(r=>r.id===cid),q=state.count;
 q.team=ptItemTeam(sch,name);q.offset=0;ptPut('tsiSO_team_'+cid,q.team);
 await loadCount();
}
CHG['pt-pic']=async el=>ptPick(el.value);
ACT['pt-iam']=async el=>ptPick(el.dataset.name);
async function ptCommit(teams,rev,msg){
 if(countHasDirty())await flushCountDirty();
 const cid=state.count.data.cycle_id;
 try{await rpc('pos_team_set',{p_cycle:cid,p_teams:teams,p_rev:rev});toast(msg)}
 catch(ex){toast((ex.message||'').replace(/^PEMBAGIAN_BERUBAH: /,''),true);await loadCount();return false}
 await loadCount();return true;
}
/* Editor dipakai di dua tempat: 'b' = form jadwal, 'c' = jendela di Counting */
const ptEd=w=>w==='b'?state.builder?.pt:state.ptEdit;
const ptRow=(t={})=>({name:t.name||'',user_id:t.user_id||null,pos:new Set(t.pos||[])});
function ptEditorHTML(w,ed){
 const free=POS.filter(([k])=>!ed.teams.some(t=>t.pos.has(k))).map(x=>x[1]);
 const itemTeams=w==='b'&&state.builder.scopeMode==='TEAMS'&&state.builder.teams.length;
 return `<datalist id="ptNames_${w}">${(ed.people?.accounts||[]).map(a=>`<option value="${escapeHTML(a.name)}"></option>`).join('')}</datalist>
  ${ed.teams.map((t,i)=>`<div class="pt-row"><input class="input" list="ptNames_${w}" maxlength="60" placeholder="Nama tim / PIC" value="${escapeHTML(t.name)}" data-change="pt-name" data-w="${w}" data-i="${i}" aria-label="Nama tim atau PIC ${i+1}"/>
   <div class="pt-cols">${POS.map(([k,l])=>`<button type="button" class="pt-col ${t.pos.has(k)?'on':''}" aria-pressed="${t.pos.has(k)}" data-act="pt-col" data-w="${w}" data-i="${i}" data-k="${k}">${l}</button>`).join('')}</div>
   <button type="button" class="btn danger" data-act="pt-del" data-w="${w}" data-i="${i}">Hapus</button></div>`).join('')}
  <div class="row pt-tools"><button type="button" class="btn outline" data-act="pt-add" data-w="${w}">+ Tambah Tim / PIC</button>
   ${itemTeams?`<button type="button" class="btn outline" data-act="pt-items" data-w="${w}">Ambil nama Tim / POS di atas</button>`:''}
   ${!ed.teams.length&&ed.people?.last?.length?`<button type="button" class="btn outline" data-act="pt-last" data-w="${w}">Pakai pembagian SO terakhir</button>`:''}</div>
  ${!free.length&&ed.teams.some(t=>t.name&&!t.pos.size)?`<div class="note warning small"><b>${escapeHTML(ed.teams.filter(t=>t.name&&!t.pos.size).map(t=>t.name).join(', '))}</b> belum memegang kolom, jadi tidak bisa mengisi angka.</div>`:''}
  ${ed.teams.length?`<small class="muted">${free.length===4?'Belum ada kolom yang dipilih, jadi SO ini tidak dikunci.':free.length?`<b>${free.join(', ')}</b> belum dibagi: bisa diisi semua tim.`:'Semua kolom sudah dibagi.'} Satu kolom boleh dipegang lebih dari satu tim.</small>`:''}`;
}
function ptDraw(w){
 const ed=ptEd(w),box=w==='b'?$('#bPosTeam'):$('#ptBody');if(!box)return;
 if(!ed){box.innerHTML=!ptAvailable&&isAdmin()?'<div class="note warning small">Kunci kolom per tim/PIC belum aktif. Jalankan SQL 202612280058_kunci_kolom_tim.sql.</div>':'';return}
 box.innerHTML=w==='b'?`<div class="scope-box"><div class="scope-head"><b>🔒 Kunci kolom hitung per Tim / PIC</b><span class="small muted">Opsional. Bisa dipindah nanti di Counting.</span></div>${ptEditorHTML(w,ed)}</div>`:ptEditorHTML(w,ed);
}
CHG['pt-name']=el=>{const ed=ptEd(el.dataset.w),t=ed?.teams[+el.dataset.i];if(!t)return;t.name=el.value.trim();
 t.user_id=(ed.people?.accounts||[]).find(a=>ptSame(a.name,t.name))?.id||null};
ACT['pt-col']=el=>{const t=ptEd(el.dataset.w)?.teams[+el.dataset.i];if(!t)return;const k=el.dataset.k;t.pos.has(k)?t.pos.delete(k):t.pos.add(k);ptDraw(el.dataset.w)};
ACT['pt-add']=el=>{const w=el.dataset.w,ed=ptEd(w);if(!ed)return;ed.teams.push(ptRow());ptDraw(w);
 const f=$$(`[data-change="pt-name"][data-w="${w}"]`);f[f.length-1]?.focus()};
ACT['pt-del']=el=>{const ed=ptEd(el.dataset.w);if(!ed)return;ed.teams.splice(+el.dataset.i,1);ptDraw(el.dataset.w)};
ACT['pt-last']=el=>{const ed=ptEd(el.dataset.w);if(!ed)return;ed.teams=(ed.people?.last||[]).map(ptRow);ptDraw(el.dataset.w)};
ACT['pt-items']=el=>{const ed=ptEd(el.dataset.w);if(!ed)return;
 for(const t of state.builder.teams){const nm=(t.name||'').trim();if(nm&&!ed.teams.some(x=>ptSame(x.name,nm)))ed.teams.push(ptRow({name:nm}))}ptDraw(el.dataset.w)};
function ptPayload(ed){
 const rows=ed.teams.filter(t=>t.name||t.pos.size),seen=new Set();
 for(const t of rows){
  if(!t.name)throw Error('Kunci kolom: isi nama tim/PIC untuk kolom yang sudah dipilih.');
  const key=t.name.toUpperCase();if(seen.has(key))throw Error(`Kunci kolom: nama ${t.name} dipakai dua kali.`);seen.add(key);
 }
 return rows.map(t=>({name:t.name,user_id:t.user_id,pos:POS.map(x=>x[0]).filter(k=>t.pos.has(k))}));
}
async function ptBuilderLoad(b){
 const store=b.store,first=!b.pt;
 const [people,cur]=await Promise.all([ptRpc('pos_team_people',{p_store:store}),first&&b.cycleId?ptRpc('pos_team_get',{p_cycle:b.cycleId}):null]);
 if(state.builder!==b||b.store!==store)return;
 if(!people)return ptDraw('b');
 if(first)b.pt={teams:(cur?.teams||[]).map(ptRow),rev:cur?.rev??null};
 b.pt.people=people;
 // Toko diganti: nama tetap, akun dicocokkan ulang dengan toko baru.
 b.pt.teams.forEach(t=>{t.user_id=people.accounts.find(a=>ptSame(a.name,t.name))?.id||null});
 if(first)b.pt.orig=JSON.stringify(ptPayload(b.pt));
 ptDraw('b');
}
async function ptBuilderSave(b,id,teams){
 if(!teams||!b.pt||JSON.stringify(teams)===b.pt.orig)return '';
 try{await rpc('pos_team_set',{p_cycle:id,p_teams:teams,p_rev:b.mode==='edit'?b.pt.rev:null});return ''}
 catch(ex){return (ex.message||'').replace(/^PEMBAGIAN_BERUBAH: /,'')}
}
async function ptOpen(addPos){
 const pt=state.count.pt;if(!pt)return;
 const people=await ptRpc('pos_team_people',{p_store:state.store});
 state.ptEdit={teams:pt.teams.map(ptRow),rev:pt.rev,people};
 if(addPos||!pt.teams.length){
  if(addPos)state.ptEdit.teams.forEach(t=>t.pos.delete(addPos));
  state.ptEdit.teams.push(ptRow({pos:addPos?[addPos]:[]}));
 }
 $('#ptModal')?.remove();
 const ov=document.createElement('div');ov.id='ptModal';ov.className='modal-bg';
 ov.innerHTML=`<div class="modal pt-modal"><div class="modal-head"><div><h3>Atur kolom hitung per tim</h3><p>Angka yang sudah terisi tidak berubah. Perangkat lain menyesuaikan otomatis.</p></div><button class="x" data-act="pt-close" title="Tutup">×</button></div>
  <div class="pt-body" id="ptBody"></div><div class="modal-foot"><button class="btn outline" data-act="pt-close">Batal</button><button class="btn primary" data-act="pt-save">Simpan pembagian</button></div></div>`;
 document.body.appendChild(ov);ptDraw('c');
 const f=$$('#ptBody [data-change="pt-name"]');if(f.length&&!f[f.length-1].value)f[f.length-1].focus();
}
ACT['pt-edit']=async()=>ptOpen();
ACT['pt-close']=()=>{$('#ptModal')?.remove();state.ptEdit=null};
ACT['pt-save']=async()=>{
 const ed=state.ptEdit;if(!ed)return;
 const teams=ptPayload(ed);
 const lost=(state.count.pt?.teams||[]).map(o=>{const now=teams.find(t=>ptSame(t.name,o.name)),open=k=>!teams.some(t=>t.pos.includes(k));
  const c=POS.filter(([k])=>o.pos.includes(k)&&!now?.pos.includes(k)&&!open(k)).map(x=>x[1]);return c.length?`• ${o.name}: ${c.join(', ')}`:''}).filter(Boolean);
 if(lost.length&&!confirm(`Tim ini tidak bisa lagi mengisi kolom berikut:\n${lost.join('\n')}\n\nAngka yang sudah terisi tidak berubah. Lanjutkan?`))return;
 if(state.count.data&&await ptCommit(teams,ed.rev,'Pembagian kolom disimpan.'))ACT['pt-close']();
 else if(state.count.pt)ed.rev=state.count.pt.rev; // sudah dimuat ulang; simpan berikutnya memakai versi terbaru
};
// Kolom dipindah saat perangkat ini masih mengetik: buang ketikan di kolom itu saja, simpan sisanya.
async function ptRejected(tr,d,ex){
 state.count.pt=await rpc('pos_team_get',{p_cycle:d.cycle_id});
 const pic=ptPic(d.cycle_id),dr=readCountDraft(d.cycle_id),row=dr[tr.dataset.sku]||{},lost=[];
 for(const [k,l] of POS){const inp=fieldOf(tr,k);if(!inp?.dataset.dirty||ptCan(k,pic))continue;
  lost.push(`${l} = ${inp.value||'kosong'}`);delete inp.dataset.dirty;draftDrop(row,k);inp.disabled=true}
 if(!lost.length)throw Error((ex.message||'').replace(/^KOLOM_TERKUNCI: /,''));
 draftPut(dr,tr.dataset.sku,row);writeCountDraft(d.cycle_id,dr);
 ptStale=true;
 if(tr.querySelector('[data-dirty]'))await saveRow(tr);
 toast(`Tidak tersimpan: ${lost.join(', ')}. ${(ex.message||'').replace(/^KOLOM_TERKUNCI: k/,'K')}`,true);
 // Kunci kolom yang sudah pindah di semua baris tanpa mengganggu ketikan di kolom lain, lalu muat ulang bila aman.
 $$('#countTable .pos').forEach(i=>{if(!i.dataset.dirty&&!ptCan(i.dataset.pos,pic))i.disabled=true});
 if(document.activeElement?.disabled)document.activeElement.blur();
 ptRefresh();
}
function ptRefresh(){if(ptStale&&state.page==='count'&&!isTypingCount()&&!countHasDirty()){ptStale=false;loadCount().catch(()=>{})}}
document.addEventListener('focusout',()=>{if(ptStale)setTimeout(ptRefresh,600)});
async function ptMissing(cid){
 const pt=await ptRpc('pos_team_get',{p_cycle:cid}).catch(()=>null);if(!pt?.progress)return '';
 return POS.map(([k,l])=>{const m=pt.progress.total-pt.progress[k],o=ptOwners(k,pt.teams);return m>0?`${l}${o.length?' ('+o.join(', ')+')':''} ${n(m)} item`:''}).filter(Boolean).join(', ');
}

/* ---------- v52: Kelola toko (Admin) ---------- */
function storeAdminHTML(list){
 if(!list)return `<div class="card"><div class="card-head"><h3>3. Toko</h3></div><div class="note warning">Jalankan SQL 052 (202612190052_toko_grand_bersih_pos.sql) untuk menambah toko dari aplikasi.</div></div>`;
 const areas=[...new Set([...SPV_AREAS,...list.map(x=>x.area).filter(Boolean)])];
 const areaOpts=sel=>`<option value="">— Area —</option>${areas.map(a=>`<option value="${escapeHTML(a)}" ${a===sel?'selected':''}>${escapeHTML(a)}</option>`).join('')}`;
 return `<div class="card" id="storeAdmin"><div class="card-head"><h3>3. Toko</h3><span class="muted small">${n(list.filter(x=>x.active).length)} toko aktif</span></div>
  <p class="small muted">Tambah toko baru langsung dari aplikasi. Setelah ditambah: atur SPV di bagian 4, aktifkan akun Store untuk toko itu, lalu upload inventory. Toko yang sudah punya data tidak bisa dihapus.${g54Available?' <b>Kosongkan Inventory</b> menghapus inventory aktif toko (riwayat upload &amp; SO tetap) agar bisa diganti file lain.':''}</p>
  <div class="toolbar store-add"><input class="input" id="stCode" maxlength="20" placeholder="Kode (contoh TPK-PLM)" style="text-transform:uppercase;max-width:190px"/><input class="input grow" id="stName" maxlength="80" placeholder="Nama toko (contoh Tigalapankaos Polman)"/><select class="input select" id="stArea">${areaOpts('')}</select>${btn('+ Tambah Toko','store-add','primary')}</div>
  <div class="tablewrap"><table><thead><tr><th>Kode</th><th>Nama</th><th>Area</th><th class="num">Inventory</th><th class="num">SO</th><th class="num">Akun</th><th>Aksi</th></tr></thead><tbody>
  ${list.map(x=>{const used=Number(x.inventory_count)||Number(x.so_count)||Number(x.user_count);const id=escapeHTML(x.code);return `<tr><td class="mono"><b>${id}</b>${x.active?'':' <small class="muted">(nonaktif)</small>'}</td>
   <td><input class="input" id="stn-${id}" maxlength="80" value="${escapeHTML(x.name)}"/></td>
   <td><select class="input select" id="sta-${id}">${areaOpts(x.area)}</select></td>
   <td class="num">${n(x.inventory_count)}</td><td class="num">${n(x.so_count)}</td><td class="num">${n(x.user_count)}</td>
   <td><div class="row">${btn('Simpan','store-save','outline sm',{code:x.code})}${g54Available&&Number(x.inventory_count)>0?btn('Kosongkan Inventory','g54-inv-clear','outline sm',{code:x.code,name:x.name,count:x.inventory_count}):''}${used?'<button class="btn danger sm" disabled title="Toko sudah punya inventory, SO, atau akun">Hapus</button>':btn('Hapus','store-del','danger sm',{code:x.code,name:x.name})}</div></td></tr>`}).join('')}
  </tbody></table></div></div>`;
}
async function reloadStores(){const me=await rpc('me');state.me=me;state.stores=me.stores||[];invalidateReportCache();try{await refreshDashboard()}catch(e){}}
ACT['store-add']=async()=>{
 const code=($('#stCode')?.value||'').trim().toUpperCase(),name=($('#stName')?.value||'').trim(),area=$('#stArea')?.value||'';
 if(!code||!name)throw Error('Isi kode dan nama toko.');
 if(state.stores.some(s=>s.code===code)&&!confirm(`Kode ${code} sudah ada. Perbarui nama/area toko itu?`))return;
 const r=await rpc('store_save',{p_code:code,p_name:name,p_area:area||null});
 await reloadStores();toast(r.created?`Toko ${r.name} (${r.code}) ditambahkan.`:`Toko ${r.code} diperbarui.`);await render();
};
ACT['store-save']=async el=>{
 const code=el.dataset.code,name=($('#stn-'+CSS.escape(code))?.value||'').trim(),area=$('#sta-'+CSS.escape(code))?.value||'';
 await rpc('store_save',{p_code:code,p_name:name,p_area:area||null});
 await reloadStores();toast('Toko disimpan');await render();
};
ACT['store-del']=async el=>{
 if(!confirm(`Hapus toko ${el.dataset.name} (${el.dataset.code})? Hanya bisa untuk toko yang belum punya data.`))return;
 await rpc('store_delete',{p_code:el.dataset.code});
 await reloadStores();toast('Toko dihapus');await render();
};

/* ---------- Audit ---------- */
async function loadAudit(){
 const box=$('#auditCard');if(!box)return;
 const rows=await rpc('audit_list',{p_limit:100});
 box.innerHTML=`<h3 class="heading">Audit Trail (100 aktivitas terakhir)</h3>${rows.length?`<div class="tablewrap"><table><thead><tr><th>Waktu</th><th>User</th><th>Toko</th><th>Aktivitas</th><th>Detail</th></tr></thead><tbody>${rows.map(r=>`<tr><td>${escapeHTML(new Date(r.at).toLocaleString('id-ID'))}</td><td>${escapeHTML(r.user||'-')}</td><td>${escapeHTML(r.store||'-')}</td><td>${escapeHTML(r.event)}</td><td class="small mono">${escapeHTML(JSON.stringify(r.meta||{}).slice(0,160))}</td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">Belum ada aktivitas.</div>'}`;
}

/* ---------- v78: kotak cari langsung bekerja saat diketik ----------
   Hasil dimuat 0,4 detik setelah berhenti mengetik, dan daftar penuh kembali saat kotak dikosongkan. Hanya satu
   permintaan berjalan pada satu waktu: huruf yang diketik selama menunggu dicari sekali lagi sesudahnya, jadi hasil
   lama tidak pernah menimpa hasil baru. Tombol Cari dan Enter tetap bisa dipakai. */
const LIVE_FIND={countSearch:'count-find',valSearch:'val-find',covSearch:'cov-find',gcovSearch:'gcov-find',covSkipSearch:'cov-skip-find',arcSearch:'arc-find',trackSearch:'track-apply',repSearch:'repeat-apply'};
const LIVE_FORM={nbQ:'nbForm',nbFindQ:'nbFind'};
const finder={el:null,timer:null,busy:false,at:0,done:''};
function covTyping(){return isTypingAny()&&!(document.activeElement===finder.el&&Date.now()-finder.at>3000&&!finder.busy)}
function findLater(ms){clearTimeout(finder.timer);finder.timer=setTimeout(liveFindRun,ms)}
async function liveFindRun(){
 const el=finder.el;if(!el||!el.isConnected||finder.busy)return;
 const form=LIVE_FORM[el.id];
 if(form){$('#'+form)?.requestSubmit();return}
 const q=el.value.trim();if(q===finder.done)return;
 finder.busy=true;finder.done=q;
 try{await ACT[LIVE_FIND[el.id]]()}catch(ex){showErr(ex)}finally{finder.busy=false}
 if(finder.el?.isConnected&&finder.el.value.trim()!==finder.done)findLater(150);
}
document.addEventListener('focusin',e=>{const t=e.target;if(t===finder.el||!(LIVE_FIND[t.id]||LIVE_FORM[t.id]))return;clearTimeout(finder.timer);finder.el=t;finder.done=t.value.trim()});
document.addEventListener('input',e=>{const t=e.target;if(!LIVE_FIND[t.id]&&!LIVE_FORM[t.id])return;finder.el=t;finder.at=Date.now();findLater(400)});
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing&&LIVE_FIND[e.target.id]){e.preventDefault();findLater(0)}});
// Menyentuh bagian lain: kotak cari tidak mengambil kursor kembali.
document.addEventListener('pointerdown',e=>{if(finder.el&&e.target!==finder.el)finder.keep=false;else finder.keep=true},true);
document.addEventListener('focusin',e=>{finder.keep=e.target===finder.el});
// Halaman digambar ulang bersama kotak carinya: ketikan dan kursor dipindah ke kotak yang baru.
new MutationObserver(()=>{
 const old=finder.el;if(!old||old.isConnected)return;
 const el=LIVE_FIND[old.id]&&$('#'+old.id);if(!el){finder.el=null;clearTimeout(finder.timer);return}
 finder.el=el;
 const at=old.selectionStart??old.value.length;
 if(finder.busy||(finder.keep&&old.value.trim()!==finder.done))el.value=old.value;else finder.done=el.value.trim();
 if(!finder.keep||(document.activeElement&&document.activeElement!==document.body))return;
 el.focus({preventScroll:true});try{el.setSelectionRange(at,at)}catch(e){}
}).observe(root,{childList:true,subtree:true});

/* ---------- Mulai ---------- */
setTimeout(start); // v098: setelah seluruh berkas selesai dibaca

/* ---------- Cakupan Item (v56): satu tampilan sederhana ----------
   Kartu angka = tombol filter, satu jalan untuk Lewati (panduan "Barang tidak ada"), tindakan massal hanya
   muncul saat ada item dicentang, dan alat Admin dilipat di bawah. Bila kosong, penyebabnya dijelaskan. */
const covClearSelection=()=>{state.cov.sel=new Set();state.cov.selectMode='MANUAL'};
const covSelectedCount=()=>{const c=state.cov;return c.selectMode==='FILTER'?Number(c.data?.total_filtered||0):c.sel.size};
const covInvCount=code=>{const s=state.dashboard.find(x=>x.code===code);return s?Number(s.inventory_count)||0:null};
const COV_LABEL={ALL:'Semua item',BELUM:'Belum dihitung',SUDAH:'Sudah dihitung',DILEWATI:'Dilewati',DIPILIH:'Bisa di-SO sekarang',TERKUNCI:'Terkunci',REVIEW:'Perlu verifikasi',KOREKSI:'Rekonsiliasi data lama',DIBUKA:'Dibuka Admin'};
function covStatusHTML(x){
 const hist=x.history_status==='PERLU_VERIFIKASI'?'<span class="chip orange"><i></i>Perlu verifikasi</span>'
  :x.history_status==='KOREKSI_LOGIS'?'<span class="chip blue"><i></i>Rekonsiliasi</span>'
  :x.status==='SUDAH'?chip('TALLY','Sudah dihitung'):x.status==='DILEWATI'?'<span class="chip orange"><i></i>Dilewati</span>':chip('BELUM','Belum dihitung');
 const lock=x.unlocked?'<span class="chip green"><i></i>Dibuka Admin</span>':x.eligible?'<span class="chip blue"><i></i>Bisa di-SO</span>':'<span class="chip gray">🔒 Terkunci</span>';
 return `<div class="cov-status">${hist}${lock}</div>`;
}
function covBulkHTML(){
 const c=state.cov,cnt=covSelectedCount(),total=Number(c.data?.total_filtered||0),all=c.selectMode==='FILTER';
 if(!isAdmin()||!cnt)return '';
 return `<div class="cov-picked"><b>${n(cnt)} item dipilih</b>${!all&&total>cnt?btn(`Pilih semua ${n(total)} hasil`,'cov-pick-all','ghost'):''}
  ${btn('Buka Kunci','cov-unlock-selected','primary')}${btn('Cabut Izin','cov-lock-selected','outline')}${btn('Batal pilih','cov-selection-clear','ghost')}</div>`;
}
function covPaintBulk(){
 const c=state.cov,b=$('#covBulk');if(b)b.innerHTML=covBulkHTML();
 const items=c.data?.items||[],all=$('[data-change="cov-pick-page"]');
 if(all)all.checked=c.selectMode==='FILTER'||(items.length>0&&items.every(x=>c.sel.has(x.sku)));
 $$('[data-change="cov-pick"]').forEach(i=>{i.checked=c.selectMode==='FILTER'||c.sel.has(i.value)});
}
// Penjelasan bila tabel kosong: inventory belum ada, atau ada inventory tetapi server mengembalikan 0 item.
async function covEmptyHTML(){
 const c=state.cov,inv=covInvCount(c.store),name=escapeHTML(labelStore(c.store)||c.store);
 if(inv===0){
  const has=state.dashboard.filter(s=>Number(s.inventory_count)>0);
  return `<div class="card cov-empty"><h3>Inventory ${name} masih kosong</h3><p>Cakupan Item diambil dari inventory aktif toko. Upload file inventory dulu, lalu daftarnya akan muncul di sini.</p>
   ${btn('Buka Upload Inventory','cov-go-upload','primary')}
   ${has.length&&state.me.role!=='store'?`<p class="small muted">Toko yang sudah punya inventory:</p><div class="row">${has.map(s=>btn(`${escapeHTML(s.name)} (${n(s.inventory_count)})`,'cov-go-store','outline sm',{store:s.code})).join('')}</div>`:''}</div>`;
 }
 let list=null;try{list=await rpc('inventory_list',{p_store:c.store,p_offset:0,p_limit:50,p_search:c.search})}catch(e){}
 const items=list?.items||[];
 return `<div class="card cov-empty"><h3>Status cakupan ${name} tidak terbaca</h3><p>${inv?`Toko ini punya <b>${n(inv)}</b> item inventory, tetapi`:'Fungsi'} cakupan di database mengembalikan 0 item. Data inventory dan riwayat SO tidak diubah oleh halaman ini. Minta Admin menjalankan <b>DIAGNOSA_056_CAKUPAN.sql</b> untuk melihat penyebabnya.</p></div>
  ${items.length?`<div class="card"><h3>Inventory toko (tanpa status cakupan)</h3><p class="small muted">${n(items.length)} dari ${n(list.total)} item ditampilkan.</p><div class="tablewrap"><table><thead><tr><th>Item &amp; Warna</th><th class="num">Stok sistem</th></tr></thead><tbody>${items.map(x=>`<tr><td class="nm">${nameBadge(x.name,x.category)}</td><td class="num">${state.me.role==='store'?'—':n(x.ending)}</td></tr>`).join('')}</tbody></table></div></div>`:''}`;
}
ACT['cov-go-upload']=async()=>{state.store=state.cov.store||state.store;state.page='upload';await render()};
ACT['cov-go-store']=async el=>{const c=state.cov;Object.assign(c,{store:el.dataset.store,offset:0,search:'',filter:'ALL'});covClearSelection();await showCoverage()};
async function showCoverage(){
 const c=state.cov;
 if(c.skipMode){await showSkipWizard();return;}
 if(state.me.role==='store')c.store=state.me.store_code;
 else if(!c.store||!state.stores.some(s=>s.code===c.store)){
  // Pilihan awal: toko yang punya inventory, supaya halaman tidak terbuka dalam keadaan kosong.
  const cand=[state.store,...state.stores.map(s=>s.code)].filter(Boolean);
  c.store=cand.find(x=>covInvCount(x)>0)||cand[0]||'';
 }
 if(!c.store){$('#content').innerHTML='<div class="card empty">Akun ini belum punya toko. Minta Admin mengatur SPV Mapping di Manajemen Akses.</div>';return}
 if(isAdmin()&&c.semua!==false&&semuaAda!==false&&await semuaToko())return;
 if(c.tab!=='ITEM')return showGrandCov();
 c.sel=c.sel||new Set();c.selectMode=c.selectMode||'MANUAL';
 const live=viewTicket();
 const d=await rpc('sku_coverage',{p_store:c.store,p_filter:c.filter,p_search:c.search,p_offset:c.offset,p_limit:50});
 if(Number(d.version)!==48)throw Error('Jalankan SQL 046 (v48): hanya item dengan rasio terendah toko yang bisa dijadwalkan.');
 c.data=d;
 const s2=d.summary||{},items=d.items||[],total=Number(s2.total)||0;
 const pct=total?Math.round(100*(Number(s2.selesai_cakupan)||0)/total):0;
 const cnt={ALL:s2.total,BELUM:s2.belum,SUDAH:s2.sudah,DILEWATI:s2.dilewati,DIPILIH:s2.dipilih,TERKUNCI:s2.terkunci,REVIEW:s2.review,KOREKSI:s2.koreksi,DIBUKA:s2.dibuka};
 const tile=(v,cls)=>`<button class="cov-tile ${cls} ${c.filter===v?'on':''}" data-act="cov-filter" data-v="${v}" aria-pressed="${c.filter===v}"><small>${COV_LABEL[v]}</small><b>${n(cnt[v])}</b></button>`;
 const more=d.mulai?['TERKUNCI','DIBUKA']:['TERKUNCI','DIBUKA','REVIEW','KOREKSI'];
 const head=`${covTabsHTML()}<div class="card filter-card"><div class="filters">
   ${state.me.role!=='store'?`<select class="input select" data-change="cov-store" aria-label="Toko">${covToko(c.store)}</select>`:`<span class="chip blue">${escapeHTML(labelStore(c.store))}</span>`}
   <input id="covSearch" class="input grow" placeholder="Cari nama item" value="${escapeHTML(c.search)}"/>
   ${btn('Cari','cov-find','outline')}${rstHTML('cov')}${canManage()&&total?btn('+ Buat jadwal Partial','b-open','outline',{type:'PARTIAL',store:c.store}):''}${canSkipStore()&&total?btn('Barang tidak ada? Lewati','cov-skip-open','primary'):''}
  </div></div>`;
 if(!total){const empty=await covEmptyHTML();live();$('#content').innerHTML=head+empty;return}
 live();$('#content').innerHTML=`${head}${covMulaiHTML(d)}
 <div class="card">
  <div class="cov-progress"><div><b>${pct}% cakupan selesai</b><span class="muted small">${n(s2.selesai_cakupan)} dari ${n(total)} item · putaran ${n(s2.putaran_aktif??1)}x</span></div>${rel([[pct,pct===100?'r-baik':'r-isi']],'besar')}</div>
  <div class="cov-tiles">${tile('ALL','')}${tile('BELUM','a')}${tile('SUDAH','g')}${tile('DILEWATI','o')}${tile('DIPILIH','b')}</div>
  <div class="cov-more"><label class="small muted" for="covMore">Filter lain</label><select id="covMore" class="input select" data-change="cov-more"><option value="">Pilih…</option>${more.map(v=>`<option value="${v}" ${c.filter===v?'selected':''}>${COV_LABEL[v]} (${n(cnt[v])})</option>`).join('')}</select>
   <details class="cov-help"><summary>Cara baca</summary><div class="small">
    <p><b>Rasio</b> = berapa kali item sudah di-SO atau dilewati${d.mulai?' sejak putaran ini dimulai':''}. Item 1x baru bisa di-SO lagi setelah semua item toko selesai 1x.</p>
    <p><b>Belum dihitung</b> termasuk item yang dilewati, karena Lewati bukan hasil hitung fisik.</p>
    <p><b>Terkunci</b> = menunggu item lain, hanya untuk Partial SO. Grand SO selalu bisa memuat semua item. Admin bisa membukanya untuk satu SO tambahan.</p>
    ${d.mulai?'<p><b>Mulai ulang</b> = saat satu kegiatan Grand SO selesai (semua jadwalnya Approved dan memuat minimal setengah item toko) atau tanggal 1 Januari, rasio kembali 0x. Hasil SO lama, BA, dan Tracking tidak berubah.</p>':`<p><b>Perlu verifikasi</b> = detail SO lamanya sudah tidak lengkap. Rasio tidak direset otomatis. ${n(s2.tanpa_detail_fisik)} item punya rasio tanpa detail fisik.</p>`}</div></details></div>
  <div id="covBulk">${covBulkHTML()}</div>
  <div class="tablewrap"><table class="cov-table"><thead><tr>${isAdmin()?'<th><input type="checkbox" data-change="cov-pick-page" aria-label="Pilih semua item pada halaman"/></th>':''}<th>Item &amp; Warna</th><th class="num">Rasio</th><th>Status</th>${isAdmin()?'<th>Aksi</th>':''}</tr></thead><tbody>
  ${items.map(x=>`<tr>${isAdmin()?`<td><input type="checkbox" data-change="cov-pick" value="${escapeHTML(x.sku)}" aria-label="Pilih ${escapeHTML(x.name)}"/></td>`:''}<td class="nm">${nameBadge(x.name,x.category)}</td><td class="num"><span class="ratio ${x.ratio?'r1':'r0'}">${n(x.ratio)}x</span>${Number(x.skipped_ratio)?`<small class="cov-diff">${n(x.counted_ratio)}x SO · ${n(x.skipped_ratio)}x Lewati</small>`:''}${x.history_status==='KOREKSI_LOGIS'?`<small class="cov-diff">Data lama: ${n(x.stored_ratio)}x</small>`:''}</td><td>${covStatusHTML(x)}<small class="cov-jd" data-jd="${escapeHTML(x.sku)}"></small></td>${isAdmin()?`<td>${x.unlocked?btn('Cabut Izin','cov-lock','outline',{sku:x.sku}):!x.eligible?btn('Buka Kunci','cov-unlock','outline',{sku:x.sku}):'<span class="muted">—</span>'}</td>`:''}</tr>`).join('')||`<tr><td colspan="${isAdmin()?5:3}" class="empty">Tidak ada item "${escapeHTML(COV_LABEL[c.filter]||c.filter)}"${c.search?` dengan nama "${escapeHTML(c.search)}"`:''}. ${btn('Tampilkan semua item','cov-clear','outline sm')}</td></tr>`}
  </tbody></table></div>
  <div class="pager"><span class="small muted">${n(d.total_filtered?c.offset+1:0)}–${n(Math.min(c.offset+50,d.total_filtered))} dari ${n(d.total_filtered)} item</span><div class="row">${btn('← Sebelumnya','cov-prev','outline')}${btn('Berikutnya →','cov-next','outline')}</div></div>
 </div>
 ${isAdmin()&&!d.mulai?`<details class="card cov-admin"><summary><b>Alat Admin: periksa rasio SO</b></summary><p class="small muted">Membandingkan rasio dengan detail SO yang masih tersedia. Sinkronisasi ditolak bila ada detail SO lama yang sudah dibersihkan; gunakan Buka Kunci.</p><div class="row">${btn('Cek Rasio','cov-sync-check','outline')}${btn('Sinkronkan (hanya jika aman)','cov-sync-apply','outline')}</div><div id="covSync" class="small"></div></details>`:''}`;
 covPaintBulk();covJadwal(c.store,items.map(x=>x.sku)).catch(()=>{});
}
// v104: nomor jadwal Partial yang sedang memuat item, dibaca menyusul supaya tabel tampil lebih dulu.
async function covJadwal(store,skus){
 if(s104State===false||!skus.length)return;
 const d=await s104Rpc('jadwal_sku',{p_store:store,p_type:'PARTIAL',p_skus:skus});if(!d)return;
 const uniq=new Map(Object.values(d).flat().map(x=>[x.id,{...x,store_code:store,so_type:'PARTIAL'}]));if(!uniq.size)return;
 const no=new Map(assignNo(await listSO({store,open:true})).map(r=>[r.id,r.no]));
 for(const el of $$('.cov-jd'))el.textContent=(d[el.dataset.jd]||[]).map(x=>no.get(x.id)||'Partial SO '+fmtDate(x.planned_date)).join(', ');
}
/* ---------- v61: Cakupan Grand SO + progres per tim ---------- */
const covToko=sel=>`${isAdmin()&&semuaAda!==false?`<option value="*" ${sel==='*'?'selected':''}>Semua toko</option>`:''}${storeOptions(sel,false)}`;
// v103: tab Partial SO langsung membuka Cakupan Item dan Lewati. Progres jadwal Partial ada di sakelar kedua.
const covTabsHTML=(t=state.cov.tab)=>{const p=t==='ITEM'||t==='PARTIAL',b=(v,l,on,k)=>`<button class="type-tab ${on?'on':''} ${k}" data-act="cov-tab" data-v="${v}" role="tab" aria-selected="${!!on}">${l}</button>`;
 return `<div class="type-tabs" role="tablist" aria-label="Jenis SO">${b('GRAND','Grand SO',!p,'grand')}${b('ITEM','Partial SO',p,'partial')}</div>${p?`<div class="type-tabs sub-tabs" role="tablist" aria-label="Isi Partial SO">${b('ITEM','Cakupan Item & Lewati',t==='ITEM','partial')}${b('PARTIAL','Progres SO berjalan',t==='PARTIAL','partial')}</div>`:''}`};
const covMulaiHTML=d=>d.mulai?`<div class="note info small">Putaran Partial dihitung ulang dari nol sejak <b>${new Date(d.mulai).toLocaleDateString('id-ID',{day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Makassar'})}</b> karena ${d.sebab==='GRAND'?'Grand SO toko ini selesai':'masuk tahun baru'}. Semua item bisa dipilih lagi. Putaran berikutnya dimulai otomatis saat Grand SO selesai atau tahun berganti.</div>`:'';
const gcovReset=o=>Object.assign(state.cov.g,{team:'',filter:'ALL',search:'',offset:0,skuBuka:undefined,keSku:false},o||{});
const GCOV_LABEL={ALL:'Semua item',EMPTY:'Belum diisi',EMPTY_STOK:'Belum diisi, ada stok',PART:'Sebagian kolom',DONE:'Lengkap',SELISIH:'Selisih',TALLY:'Tally',TUNGGU:'Menunggu tim lain',NEED:'Selisih belum beralasan',AUTO0:'Dihitung 0 saat Submit',LUAR:'Di luar SO ini',...Object.fromEntries(POS.map(([k,l])=>['NO_'+k,`Belum terisi di ${l}`]))};
let g62State=null; // false = SQL 062 belum ada
async function g62Rpc(args){
 try{const d=await rpc('so_coverage',args);g62State=true;return d}
 catch(ex){if(!rpcMissing(ex,'so_coverage'))throw ex;g62State=false;state.online=true;return null}
}
const gcovPct=(done,total)=>total?Math.floor(100*done/total):0; // 100% hanya bila benar-benar semua
/* v82: progres = SKU yang sudah diisi dibagi semua SKU, sama seperti v80. SO yang sudah Submit terhitung selesai penuh.
   Jumlah SKU berstok dari SQL 081 hanya dipakai sebagai keterangan sisa di kartu "Belum diisi". */
const gcovBase=x=>({f:x.total-x.kosong,t:x.total,isi:x.isi});
const gcovSubKosong=(x,lain)=>{if(state.cov.tab!=='GRAND'||x.stok==null||!x.kosong)return lain;const k=Number(x.stok)-Number(x.stok_isi);return `${n(k)} di antaranya ada stok ${k&&canManage()?'<button class="link-btn" data-act="gcov-filter" data-v="EMPTY_STOK">Lihat</button>':''}`};
// Satu baris ringkasan: tim / semua tim, jumlah SKU, progres, lalu progres tiap posisi hitung.
function gcovRowHTML(t,g,run,canMark,extra=''){
 const on=g.team===t.key,done=t.total-t.kosong,B=gcovBase(t),p=t.fin?100:gcovPct(B.f,B.t),nm=escapeHTML(t.key?(t.name||'Tanpa tim'):t.label||'Semua tim');
 const cell=([k,l])=>{
  if(t.pos.length&&!t.pos.includes(k))return `<span class="gcov-pos off"><small>${l}</small><b>—</b></span>`;
  const f=Number(B.isi[k])||0,q=t.fin||t.posFin?.[k]?100:gcovPct(f,B.t),sel=on&&g.filter==='NO_'+k;
  return `<button class="gcov-pos ${sel?'on':''}" data-act="gcov-pos" data-key="${escapeHTML(t.key)}" data-pos="${k}" aria-pressed="${sel}" title="Lihat SKU yang belum terisi di ${l}"><small>${l}</small><b class="${q===100?'pt-ok':''}">${q}%</b><span>${n(f)} / ${n(B.t)}</span></button>`};
 return `<div class="gcov-row ${t.key?'':'all'} ${on?'on':''}">
  <button class="gcov-main" data-act="gcov-team" data-key="${escapeHTML(t.key)}" aria-pressed="${on}"><span class="gcov-tt"><b>${nm}</b><b class="${p===100?'pt-ok':''}">${run?p+'%':''}</b></span>
   ${rel([[p,p===100?'r-baik':'r-isi']])}
   <small><b>${n(t.total)} SKU</b>${run?` · ${n(done)} diisi · ${n(t.kosong)} belum${t.selisih?` · ${n(t.selisih)} selisih`:''}`:''}</small>${run&&t.acc?.dinilai?`<small class="gcov-acc">Akurasi: SKU <b class="${accCls(accOf67(t.acc))}">${accP(t.acc)}</b> (${n(t.acc.tally)} / ${n(t.acc.dinilai)} item) · QTY <b class="${accCls(t.acc.qty)}">${PA(t.acc.qty)}</b>${t.acc.sys==null?'':` (selisih ${n(t.acc.abs)} / ${n(t.acc.sys)} pcs)`}</small>`:''}</button>
  ${run?`<div class="gcov-poses">${POS.map(cell).join('')}</div>`:''}${run&&t.key&&(canMark||t.mark)?`<div class="gcov-act"><small class="${t.fin?'pt-ok':'muted'}">${t.fin?`✓ Selesai ${markTime(t.mark)}${t.mark.by?' · '+escapeHTML(t.mark.by):''}${Number(t.mark.kosong)?`. ${n(t.mark.kosong)} kolom kosong dihitung 0 saat Submit`:''}`:t.mark?'Ada item baru atau kolom dipindah sesudah ditandai. Periksa, lalu tandai lagi.':'Sudah selesai menghitung? Kolom tanpa barang boleh tetap kosong.'}</small>${canMark?teamDoneBtn(g.cycle,t.key,t.mark,t.pos.reduce((a,k)=>a+t.total-(Number(t.isi[k])||0),0)):''}</div>`:''}${extra}</div>`;
}
/* ---------- v67: akurasi live Grand SO ----------
   Setiap 5 detik hanya sidik ringan yang dibaca. Angka dan status dimuat ulang hanya bila hitungan toko berubah,
   dan hanya saat halaman ini terbuka. */
let g67State=null; // false = SQL 067 belum dijalankan
async function g67Rpc(name,args){
 if(g67State===false)return null;
 try{const d=await rpc(name,args);g67State=true;return d}
 catch(ex){if(!rpcMissing(ex,name))throw ex;g67State=false;state.online=true;return null}
}
const ACC_FILTERS=new Set(['SELISIH','TALLY','TUNGGU']);
const accCls=p=>p==null?'':p>=.95?'pt-ok':p>=.85?'acc-mid':'acc-low'; // batas warna sama dengan Dashboard
const accOf67=x=>x?.dinilai?x.tally/x.dinilai:null;
// 100% hanya bila benar-benar tanpa selisih
const accP=x=>PA(accOf67(x));
function accHTML(a,d){
 if(!a)return g67State===false&&canManage()?'<div class="note warning small">Akurasi live belum aktif. Jalankan SQL <b>202612290069_akurasi_sku_qty.sql</b> di Supabase, lalu Refresh.</div>':'';
 const x=a.semua,p=accOf67(x),live=['COUNTING','RECOUNT'].includes(d.status),name=k=>k.slice(2);
 const wait=Object.entries(a.menunggu||{}).sort((m,q)=>q[1]-m[1]).map(([k,v])=>`${escapeHTML(name(k))} ${n(v)}`).join(', ');
 const cell=(l,v,sub='',f='')=>f?`<button type="button" class="acc-cell" data-act="gcov-filter" data-v="${f}"><small>${l}</small><b>${v}</b><span>${sub}</span></button>`:`<div class="acc-cell"><small>${l}</small><b>${v}</b><span>${sub}</span></div>`;
 const tunggu=x.dinilai&&x.qty==null&&x.qty_min?`Muncul setelah ${n(x.qty_min)} item dinilai`:`<span class="acc-sub">${x.dinilai?subQty(x):subQty()}</span>`;
 const head=(f,l,val,sub)=>`<div class="acc-num" data-acc="${f}"><small>${l}</small><b class="${accCls(val)}">${PA(val)}</b><span>${sub}</span></div>`;
 return `<section class="acc" aria-label="Akurasi Grand SO"><div class="acc-main"><div class="acc-two">${head('sku',L_SKU,p,`<span class="acc-sub">${subSku(x.tally,x.dinilai)}</span>`)}${head('qty',L_QTY,x.qty,tunggu)}</div>
   <span>${live?'<span class="acc-live"><i></i>Live</span> ':''}${x.dinilai?'Dari item yang sudah selesai dihitung semua timnya.':'Muncul setelah ada item yang selesai dihitung semua timnya.'} ${live?'Diperbarui':'Data'} ${new Date(a.at).toLocaleTimeString('id-ID')}</span>${a.version===69&&canManage()?SQL76_NOTE:''}${a.version<69&&canManage()?'<div class="note warning small">by QTY per tim dan untuk akun toko aktif setelah SQL <b>202612290069_akurasi_sku_qty.sql</b> dijalankan.</div>':''}</div>
  <div class="acc-cells">${cell('Selisih',n(x.selisih),x.kurang==null?'lihat itemnya':`${n(x.kurang)} kurang · ${n(x.lebih)} lebih`,'SELISIH')}${cell('Menunggu tim lain',n(x.tunggu),wait||'belum ikut dinilai','TUNGGU')}${x.nilai==null||!isAdmin()?'':cell('Akurasi Nilai',PA(x.nilai),'berdasarkan HPP')}</div></section>`;
}
let covLive=null; // {cid,timer,sig}
function covLiveStop(){if(covLive){clearInterval(covLive.timer);covLive=null}}
function covLiveStart(cid){
 if(covLive?.cid===cid)return;
 covLiveStop();
 const me=covLive={cid,sig:'',next:0,busy:false,timer:setInterval(async()=>{
  const g=state.cov.g;
  if(!state.me||state.page!=='coverage'||state.cov.tab==='ITEM'||g.cycle!==cid||state.cov.skipMode)return covLiveStop();
  if(me.busy||serverSibuk()||Date.now()<me.next||document.visibilityState==='hidden'||covTyping()||modalOpen()||$('#appSheet'))return;
  me.busy=true;
  try{
   const sch=s78State!==false,t0=Date.now();
   const r=await (sch?callRpc('tsi_so_schedule_live',{p_store:state.cov.store,p_sig:me.sig}):callRpc('tsi_so_grand_pulse',{p_cycle:cid}));
   if(r.error||covLive!==me||covTyping())return;
   // Sidik ini dibaca SEBELUM datanya, supaya hitungan yang masuk di tengah tidak terlewat.
   // Bila server sedang lambat, jeda berikutnya otomatis lebih panjang (paling lama 20 detik).
   const wait=berat=>{me.next=Date.now()+Math.min(60000,Math.max(berat?20000:4000,(Date.now()-t0)*8))};
   if(!sch){
    if(r.data===me.sig)return;
    me.sig=r.data;
    try{await silently(()=>showGrandCov({live:true}))}catch(e){me.sig='';throw e}
    return wait(1);
   }
   if(r.data.same)return wait();
   const set=r.data.rows.map(x=>x.id+x.status).join(),row=cid==='ALL'?r.data.rows.filter(x=>x.so_type==='GRAND').map(x=>x.sig).join():r.data.rows.find(x=>x.id===cid)?.sig,list=me.set!==undefined&&me.set!==set;
   g.live=r.data;g.liveAt=Date.now();me.sig=r.data.sig;me.set=set;
   if(list){g.openAt=0;g.open=null} // ada jadwal baru, SO dimulai, atau Submit
   if(list||row!==me.row){
    me.row=row;
    try{await silently(()=>showGrandCov({live:true}))}catch(e){me.sig='';me.row='';throw e}
    return wait(1);
   }
   paintSch(); // hanya SO lain yang berubah: cukup daftar SO Schedule
   wait();
  }catch(e){}finally{me.busy=false}
 },5000)};
}
/* ---------- v78: live per SO Schedule ----------
   Satu baris per SO di toko ini. Satu permintaan ringan tiap 5 detik mencakup semua SO; tabel item hanya dimuat ulang
   bila SO yang sedang dibuka berubah. Tanpa SQL 078 halaman ini bekerja seperti v77. */
let s78State=null; // false = SQL 078 belum dijalankan
async function s78Load(store){
 if(s78State===false)return null;
 try{const d=await rpc('schedule_live',{p_store:store});s78State=true;return d}
 catch(ex){if(rpcMissing(ex,'schedule_live')){s78State=false;state.online=true}return null}
}
function schHTML(){
 const c=state.cov,g=c.g,v=g.live;
 if(s78State===false)return canManage()?'<div class="note warning small">Live per SO Schedule belum aktif. Jalankan SQL <b>202612300078_izin_dan_live_jadwal.sql</b> di Supabase, lalu Refresh.</div>':'';
 if(!v||g.liveStore!==c.store)return '';
 const no=new Map([...(g.peers||[]),...(g.open||[])].map(r=>[r.id,r.no])),mine=v.rows.filter(x=>soTypeOf(x)===c.tab);
 const run=mine.filter(x=>x.status!=='SCHEDULED').sort((p,q)=>String(no.get(p.id)||'').localeCompare(String(no.get(q.id)||''))),sch=mine.length-run.length;
 if(!run.length)return '';
 const grand=c.tab==='GRAND',now=run.some(x=>['COUNTING','RECOUNT'].includes(x.status)),canOpen=x=>(g.open||[]).some(r=>r.id===x.id);
 const row=(x,all)=>{
  const on=!all&&g.cycle===x.id,done=x.total-x.kosong,B=gcovBase(x),p=x.fin?100:gcovPct(B.f,B.t);
  const pos=([k,l])=>{const f=Number(B.isi[k])||0,q=x.fin?100:gcovPct(f,B.t);return `<span class="gcov-pos"><small>${l}</small><b class="${q===100?'pt-ok':''}">${q}%</b><span>${n(f)} / ${n(B.t)}</span></span>`};
  const inner=`<span class="gcov-tt"><b>${all?`Semua Grand SO (${n(x.so)} SO)`:escapeHTML(no.get(x.id)||`SO ${fmtDate(x.planned_date)}`)}</b><b class="${p===100?'pt-ok':''}">${p}%</b></span>
   ${rel([[p,p===100?'r-baik':'r-isi']])}${all?'':`<span class="sch-st">${chip(x.status,CYC_LAB[x.status]||'Approved')}${x.fin&&x.status!=='APPROVED'?'<small class="pt-ok">✓ semua tim selesai</small>':''}</span>`}
   <small><b>${n(x.total)} SKU</b> · ${n(done)} diisi · ${n(x.kosong)} belum</small>${x.dinilai?`<small class="gcov-acc">Akurasi: SKU <b class="${accCls(accOf67(x))}">${accP(x)}</b> (${n(x.tally)} / ${n(x.dinilai)} item)${x.qty==null?'':` · QTY <b class="${accCls(x.qty)}">${PA(x.qty)}</b>`}${x.sys==null?'':` (selisih ${n(x.abs)} / ${n(x.sys)} pcs)`}</small>`:''}`;
  return `<div class="gcov-row sch-row ${all?'all':on?'on':''}">${(all?s79State===false||run.filter(canOpen).length<2:!canOpen(x))?`<div class="gcov-main">${inner}</div>`:`<button class="gcov-main" data-act="gcov-sch" data-id="${all?'ALL':escapeHTML(x.id)}" aria-pressed="${on}">${inner}</button>`}
   <div class="gcov-poses">${POS.map(pos).join('')}</div></div>`};
 const s79=grand&&run.length>1&&s79State===false&&canManage()?'<div class="note warning small">Penjumlahan semua Grand SO belum aktif. Jalankan SQL <b>202612300079_gabungan_grand.sql</b> di Supabase, lalu muat ulang halaman.</div>':'';
 return `${s79}<div class="card sch-live"><h4 class="gcov-h">Progres semua ${grand?'Grand':'Partial'} SO ${now?'<span class="acc-live"><i></i>Live</span>':''} <small class="muted">klik satu SO untuk melihat tim dan SKU-nya · diperbarui ${new Date(v.at).toLocaleTimeString('id-ID')}</small></h4>
  <div class="gcov-rows">${grand&&run.length>1?row(v.grand,true):''}${run.map(x=>row(x)).join('')}</div>${sch?`<p class="small muted">${n(sch)} SO masih terjadwal. Progresnya muncul di sini setelah dimulai.</p>`:''}</div>`;
}
function paintSch(){const el=$('#covSch');if(el)el.innerHTML=schHTML()}
ACT['gcov-sch']=async el=>{if(state.cov.g.cycle===el.dataset.id)return;gcovReset({cycle:el.dataset.id});await showGrandCov()};
let gcovSeq=0;
const gcovCycleHTML=(list,g,tl,all)=>`<select class="input select gcov-cycle" data-change="gcov-cycle" aria-label="${tl}">${all?`<option value="ALL" ${g.cycle==='ALL'?'selected':''}>Semua Grand SO (gabungan)</option>`:''}${list.map(r=>`<option value="${escapeHTML(r.id)}" ${r.id===g.cycle?'selected':''}>${escapeHTML(r.no||'SO')} · ${CYC_LAB[r.status]}</option>`).join('')}</select>`;
const gcovQty=x=>{const f=POS.filter(([k])=>x[k]!=null&&Number(x[k])!==0).map(([k,l])=>`${l} <b>${n(x[k])}</b>`);return f.join(' · ')||(POS.some(([k])=>x[k]!=null)?'0':'—')};
/* ---------- v79: semua Grand SO dijumlahkan ----------
   Setiap SO tampil seperti satu tim/POS. Semua angka datang dari satu permintaan (grand_all), dan hanya dimuat ulang
   bila sidik ringan schedule_live menunjukkan ada hitungan yang berubah. */
/* ---------- v91: satu halaman cakupan untuk semua Grand SO satu toko ----------
   Pembaginya selalu inventory toko: selesai + sebagian + belum + belum terjadwal = jumlah SKU inventory.
   SKU yang sama boleh dihitung di beberapa pos; di sini dihitung satu SKU dan hitungannya dijumlahkan. */
let s91State=null; // false = SQL 091 belum dijalankan
const CAK=[['LENGKAP','lengkap','Selesai di semua pos','c-lengkap'],['SEBAGIAN','sebagian','Baru dihitung sebagian pos','c-sebagian'],['BELUM','belum','Belum dihitung','c-belum'],['LUAR','luar','Belum masuk jadwal','c-luar']];
const CAK_F={ALL:'Semua SKU inventory',SUDAH:'Sudah dihitung',LENGKAP:'Selesai di semua pos',SEBAGIAN:'Baru dihitung sebagian pos',BELUM:'Belum dihitung',LUAR:'Belum masuk jadwal',SELISIH:'Selisih',TALLY:'Tally',TUNGGU:'Menunggu pos lain',S_SELISIH:'Selisih sementara',S_KURANG:'Kurang sementara',S_LEBIH:'Lebih sementara',KURANG:'Selisih kurang',LEBIH:'Selisih lebih',CURIGA:'Mungkin terhitung dobel',STOKBEDA:'Stok sistem berbeda antar jadwal',DOBEL:'Dihitung di lebih dari satu pos',SISA:'Kekurangan belum masuk BA',LAMA:'Tidak ada di inventory terbaru',...Object.fromEntries(POS.map(([k,l])=>['NO_'+k,`Belum terisi di ${l}`]))};
// Daftar yang bisa dibuka dan ditutup. Tanpa pilihan pengguna, daftar terbuka sendiri saat ada filter, pos, atau pencarian.
const cakBuka=g=>g.skuBuka??!!(g.team||g.search||g.filter!=='ALL');
document.addEventListener('click',e=>{const d=e.target.closest?.('summary')?.parentElement;if(d?.dataset.lipat)state.cov.g[d.dataset.lipat]=!d.open});
const cakMinta=()=>{const c=state.cov,g=c.g;if(!CAK_F[g.filter])g.filter='ALL';if(g.putStore!==c.store){g.putStore=c.store;g.put=null}
 return rpc('grand_cakupan',{p_store:c.store,p_putaran:g.put||null,p_so:g.team||null,p_filter:g.filter,p_search:g.search,p_offset:g.offset,p_limit:50}).then(v=>({v}),ex=>({ex}))};
async function cakupanGabungan({live,stale,list,awal}){
 const c=state.cov,g=c.g,store=state.me.role==='store';let d;
 const z=await (awal||cakMinta());
 if(z.ex){if(!rpcMissing(z.ex,'grand_cakupan'))throw z.ex;s91State=false;state.online=true;return false}
 d=z.v;s91State=true;
 if(stale())return true;
 if(live&&(covTyping()||modalOpen()||$('#appSheet'))){if(covLive)covLive.sig='';return true}
 const so=assignNo(d.so.map(x=>({...x}))),lama=new Map((g.peers||[]).map(r=>[r.id,r.no])),hari=new Set(so.map(x=>x.planned_date)).size>1;
 const pakai=so.map(x=>lama.get(x.id)||x.no),unik=new Set(pakai).size===so.length; // nomor sama dengan layar lain, selama tidak kembar
 so.forEach((x,i)=>{if(unik)x.no=pakai[i];x.pdk=(hari?x.planned_date.slice(8)+'/'+x.planned_date.slice(5,7)+' ':'')+'#'+x.no.split('-').pop();x.nm=(x.tim?.length?x.tim.join(', '):x.notes)||x.pic||'';x.beres=['SUBMITTED','APPROVED'].includes(x.status)});
 so.sort((a,b)=>a.no.localeCompare(b.no));
 g.cycle='ALL';d.semua={total:Number(d.sku||0)+Number(d.lama||0)};g.data=d;
 const jalan=so.some(x=>['COUNTING','RECOUNT'].includes(x.status));
 if(s78State!==false&&jalan)covLiveStart('ALL');else covLiveStop();
 const inv=Number(d.inventory),kepala=`<div class="cak-kepala">${covTabsHTML()}<div class="cak-pilih">${store?`<h2>${escapeHTML(labelStore(c.store))}</h2>`:`<select class="input select" data-change="cov-store" aria-label="Toko">${covToko(c.store)}</select>`}
  ${d.daftar?.length>1?`<select class="input select" data-change="cak-putaran" aria-label="Putaran Grand SO">${d.daftar.map(x=>`<option value="${x.no}" ${x.no===d.putaran?'selected':''}>Grand SO ${fmtDate(x.dari)}${x.sampai!==x.dari?' – '+fmtDate(x.sampai):''} · ${n(x.so)} jadwal${x.buka?'':' · selesai'}</option>`).join('')}</select>`:''}
  ${jalan?`<span class="acc-live"><i></i>Live</span>`:''}</div></div>`;
 if(!so.length){$('#content').innerHTML=kepala+`<div class="card empty"><b>Belum ada Grand SO di ${escapeHTML(labelStore(c.store)||c.store)}.</b><br>Inventory toko berisi ${n(inv)} SKU. <br>${canManage()?btn('+ Buat jadwal Grand SO','b-open','primary',{type:'GRAND',store:c.store}):'Jadwal dibuat di menu SO Schedule.'}</div>`;return true}
 const p=gcovPct(d.sudah,inv),dinilai=Number(d.tally)+Number(d.selisih),pick=so.find(x=>x.id===g.team),by=new Map(so.map(x=>[x.id,x]));
 const bisaIsi=nb64State!==false&&list.some(r=>r.status==='COUNTING');
 const f=(v,t)=>`<button class="link-btn" data-act="gcov-filter" data-v="${v}">${t}</button>`;
 const info=[Number(d.luar)?`<b>${n(d.luar)} SKU inventory belum masuk jadwal mana pun.</b> ${btn('Buat jadwal baru','luar-baru','primary sm',{store:c.store})} ${btn('Masukkan ke jadwal yang ada','luar-jadwal','outline sm',{store:c.store,ada:'1'})} <span aria-hidden="true">|</span> ${f('LUAR','Lihat SKU')}`:'',
  Number(d.lama)?`<b>${n(d.lama)} SKU ada di SO tetapi tidak ada di inventory terbaru</b>, biasanya karena ganti nama. ${Number(d.lama_isi)?`${n(d.lama_isi)} sudah dihitung dan hitungannya tetap tersimpan. `:''}${f('LAMA','Lihat SKU')}`:'',
  Number(d.curiga)?`<b>${n(d.curiga)} SKU mungkin terhitung dobel.</b> Totalnya lebih, dan menjadi pas bila satu pos tidak dihitung. Cek apakah rak yang sama dihitung dua pos. ${f('CURIGA','Lihat SKU')}`:'',
  Number(d.stokbeda)?`<b>${n(d.stokbeda)} SKU punya stok sistem berbeda antar jadwal</b>, karena inventory diunggah lagi saat SO berjalan. Yang dipakai adalah stok dari jadwal yang terakhir dimulai. ${f('STOKBEDA','Lihat SKU')}`:'',
  Number(d.sisa)?`<b>${n(d.sisa)} SKU punya kekurangan yang belum tercatat di BA</b> karena jadwal yang menunggunya sudah dihapus. Lakukan Revalidasi pada BA terkait. ${f('SISA','Lihat SKU')}`:'',
  Number(d.arsip)?`${n(d.arsip)} SKU sudah selesai dan rinciannya sudah dipindah ke Google Drive.`:''].filter(Boolean);
 const baris=x=>{const q=x.beres?100:gcovPct(x.sudah,x.total),on=g.team===x.id;
  return `<div class="pos-baris ${on?'on':''}"><button class="pos-utama" data-act="gcov-team" data-key="${escapeHTML(x.id)}" aria-pressed="${on}" title="${escapeHTML(x.no)}"><span class="pos-nama"><b>${escapeHTML(x.pdk)}</b><span>${escapeHTML(x.nm)}</span></span><span class="pos-tahap">${tahap(x.status)}<small>${CYC_LAB[x.status]||'Approved'}</small></span>
   <span class="pos-maju">${rel([[q,q===100?'r-baik':'r-isi']])}<small><b>${n(x.sudah)}</b> dari ${n(x.total)} SKU · ${n(x.pcs)} pcs</small></span><b class="pos-persen">${q}%</b></button>
   ${on?`<div class="pos-rinci">${POS.map(([k,l])=>{const v=Number(x.pos?.[k])||0,w=x.beres?100:gcovPct(v,x.total);return `<button data-act="gcov-pos" data-key="${escapeHTML(x.id)}" data-pos="${k}" aria-pressed="${g.filter==='NO_'+k}" title="Lihat SKU yang belum terisi di ${l}"><span>${l}<b>${n(v)}/${n(x.total)}</b></span>${rel([[w,w===100?'r-baik':'r-isi']])}</button>`}).join('')}${list.some(r=>r.id===x.id)?btn('Rincian tim','gcov-sch','outline sm',{id:x.id}):''}</div>`:''}</div>`};
 const st=x=>({BELUM:()=>chip('BELUM','Belum dihitung'),TALLY:()=>chip('TALLY'),SELISIH:()=>chip('SELISIH'),TUNGGU:()=>x.penuh?chip('COUNTING','Menunggu Submit'):chip('COUNTING','Menunggu pos lain'),ARSIP:()=>'<span class="chip gray">Selesai, rincian di Drive</span>',LUAR:()=>'<span class="chip orange"><i></i>Belum masuk jadwal</span>'}[x.st]?.()||'')+(x.ada?'':'<small class="muted">tidak ada di inventory</small>');
 const isi=x=>{const a=x.so.filter(o=>o.isi),b=x.so.length-a.length;return a.map(o=>`<span class="pos-isi" title="${escapeHTML(by.get(o.id)?.no||'')}">${escapeHTML(by.get(o.id)?.pdk||'SO')} <b>${o.total==null?'selesai':n(o.total)}</b></span>`).join('')+(b&&x.st!=='LUAR'?`<small class="muted">${a.length?'+':''}${n(b)} pos belum</small>`:'')||'<span class="muted">—</span>'};
 const beda=x=>{if(x.total==null||!['TALLY','SELISIH','TUNGGU'].includes(x.st))return '—';const v=x.total-x.sistem;if(x.st==='TUNGGU')return `<span class="muted" title="Sementara, menunggu pos lain">${v>0?'+':''}${n(v)}</span>`;return `<b class="${v<0?'acc-low':v>0?'pt-ok':''}">${v>0?'+':''}${n(v)}</b>`};
 // v92: akurasi SKU dan pcs, masing-masing dengan jumlah selisih kurang dan lebih
 const rinci=d.sku_kurang!=null,abs=Number(d.pcs_kurang)+Number(d.pcs_lebih),net=Number(d.pcs_lebih)-Number(d.pcs_kurang);
 const nilai=(cls,jdl,v,teks,besar,ket,k,l,sat,S='')=>`<article class="nilai ${cls}">${ring(100*v,teks,S?'':ringCls(v))}<div class="nilai-isi"><h4>${jdl}</h4><p><b>${besar}</b> ${ket}</p>${k==null?'':`<div class="nilai-arah"><button data-act="gcov-filter" data-v="${S}KURANG" class="kurang ${g.filter===S+'KURANG'?'on':''}"><span>Kurang</span><b>${n(k)}</b> ${sat}</button><button data-act="gcov-filter" data-v="${S}LEBIH" class="lebih ${g.filter===S+'LEBIH'?'on':''}"><span>Lebih</span><b>${n(l)}</b> ${sat}</button></div>`}</div></article>`;
 // v96: selama masih ada pos yang belum selesai, akurasi dihitung dari semua SKU yang sudah terisi dan bergerak mengikuti hitungan
 const m=Number(d.tunggu)&&Number(d.smt?.sku)?d.smt:null;
 const akurasi=m?`<section class="nilai-dua">${nilai('n-sku','Akurasi SKU sementara',m.tally/m.sku,accP({tally:Number(m.tally),dinilai:Number(m.sku)}),`<button class="link-btn" data-act="gcov-filter" data-v="S_SELISIH">${n(m.sku-m.tally)} SKU selisih</button>`,`dari ${n(m.sku)} SKU yang sudah dihitung`,m.sku_kurang,m.sku_lebih,'SKU','S_')}
  ${m.qty==null?'':nilai('n-qty','Akurasi QTY sementara',Number(m.qty),PA(m.qty),m.pcs==null?'':`${n(Number(m.pcs_kurang)+Number(m.pcs_lebih))} pcs selisih`,m.pcs==null?'dari stok sistem':`dari ${n(m.pcs)} pcs, bersih\u00a0${signed(m.pcs_lebih-m.pcs_kurang)}`,m.pcs_kurang,m.pcs_lebih,'pcs','S_')}
  <p class="nilai-ket">Bergerak mengikuti hitungan yang masuk. ${dinilai?`${n(dinilai)} SKU sudah pasti dengan akurasi <b>${accP({tally:Number(d.tally),dinilai})}</b>. `:''}<button class="link-btn" data-act="gcov-filter" data-v="TUNGGU">${n(d.tunggu)} SKU</button> masih menunggu pos lain, jadi selisih kurangnya masih bisa mengecil.</p></section>`
 :dinilai?`<section class="nilai-dua">${nilai('n-sku','Akurasi SKU',d.tally/dinilai,accP({tally:Number(d.tally),dinilai}),`<button class="link-btn" data-act="gcov-filter" data-v="SELISIH">${n(d.selisih)} SKU selisih</button>`,`dari ${n(dinilai)} SKU yang dinilai`,rinci?d.sku_kurang:null,d.sku_lebih,'SKU')}
  ${d.qty==null?'':nilai('n-qty','Akurasi QTY',Number(d.qty),PA(d.qty),rinci?`${n(abs)} pcs selisih`:'',rinci?`dari ${n(d.dinilai_pcs)} pcs, bersih\u00a0${signed(net)}`:'dari stok sistem',rinci?d.pcs_kurang:null,d.pcs_lebih,'pcs')}
  ${Number(d.tunggu)||Number(d.sementara)?`<p class="nilai-ket">${Number(d.tunggu)?`<button class="link-btn" data-act="gcov-filter" data-v="TUNGGU">${n(d.tunggu)} SKU</button> belum dinilai karena masih menunggu pos lain. `:''}${Number(d.sementara)?'Angka ini masih bisa berubah sampai semua pos Submit.':''}</p>`:''}</section>`
  :Number(d.tunggu)?`<section class="nilai-dua"><p class="nilai-ket">Akurasi muncul setelah SKU selesai dihitung di semua pos yang memuatnya. Saat ini <button class="link-btn" data-act="gcov-filter" data-v="TUNGGU">${n(d.tunggu)} SKU</button> masih menunggu pos lain.</p></section>`:'';
 const keepX=live?$('.cak-tabel')?.closest('.tablewrap')?.scrollLeft||0:0,keepY=scrollY,fil=Object.keys(CAK_F).filter(k=>g.filter===k||!/^(NO|S)_/.test(k)&&!(['SISA','LAMA','DOBEL','CURIGA','STOKBEDA'].includes(k)&&!Number(d[k.toLowerCase()]))&&!(['KURANG','LEBIH'].includes(k)&&d.sku_kurang==null));
 $('#content').innerHTML=`${kepala}
 <section class="card cak-utama ${live?'':'masuk'}"><div class="cak-atas"><div class="cak-besar"><b>${p}<i>%</i></b><div><h3>${n(d.sudah)} dari ${n(inv)} SKU sudah dihitung</h3><p>${n(so.length)} jadwal digabung. ${n(d.pcs)} pcs terhitung${d.pcs_sistem==null?'':` dari ${n(d.pcs_sistem)} pcs di sistem`}.</p></div></div>
</div>
  ${rel(CAK.map(([,k,,w])=>[inv?100*d[k]/inv:0,w]),'raksasa')}
  <div class="cak-legenda">${CAK.map(([v,k,l,w])=>`<button data-act="gcov-filter" data-v="${v}" class="${g.filter===v?'on':''}" aria-pressed="${g.filter===v}"><i class="${w}"></i><span>${l}</span><b>${n(d[k])}</b></button>`).join('')}<div class="cak-jumlah"><span>Inventory toko</span><b>${n(inv)}</b></div></div>
  ${info.length?`<ul class="cak-info">${info.map(x=>`<li>${x}</li>`).join('')}</ul>`:''}</section>
 ${akurasi}
 <section class="card"><div class="card-head"><div><h3>Progres per pos</h3><p class="muted small">Klik satu pos untuk melihat SKU dan kolom hitungnya.</p></div>${canManage()&&Number(d.ganda)?btn('Hitung ulang gabungan','satu-ulang','ghost sm'):''}</div><div class="pos-daftar">${so.map(baris).join('')}</div></section>
 <details class="card bukatutup" id="cakSku" data-lipat="skuBuka" ${cakBuka(g)?'open':''}><summary><h3>${pick?`SKU di pos ${escapeHTML(pick.pdk)}${pick.nm?', '+escapeHTML(pick.nm):''}`:'Daftar SKU'}</h3><span class="muted small">${g.filter!=='ALL'?CAK_F[g.filter]+' · ':''}${n(d.total_filtered)} SKU</span><i class="bt-ikon"></i></summary>
  ${pick||g.filter!=='ALL'||g.search?`<div class="bt-semua">${btn('Tampilkan semua SKU','gcov-reset','ghost sm')}</div>`:''}
  <div class="toolbar"><input id="gcovSearch" class="input grow" placeholder="Cari nama item" value="${escapeHTML(g.search)}"/>${btn('Cari','gcov-find','outline')}<select class="input select" data-change="gcov-more" aria-label="Filter SKU">${fil.map(k=>`<option value="${k}" ${k===g.filter?'selected':''}>${k==='ALL'&&pick?'Semua SKU pos ini':CAK_F[k]}</option>`).join('')}</select></div>
  <div class="tablewrap"><table class="cak-tabel"><thead><tr><th>Item &amp; Warna</th><th>Status</th><th>Hitungan per pos</th><th class="num">Total</th>${store?'':'<th class="num">Sistem</th><th class="num">Beda</th>'}</tr></thead><tbody>${d.items.map(x=>`<tr data-gsku="${escapeHTML(x.sku)}"><td class="nm">${nameBadge(x.name,x.category)}</td><td>${st(x)}${x.curiga?'<small class="cek-dobel">cek dobel</small>':''}</td><td>${isi(x)}</td><td class="num"><b>${x.total==null?'—':n(x.total)}</b></td>${store?'':`<td class="num">${n(x.sistem)}</td><td class="num">${beda(x)}</td>`}</tr>`).join('')||`<tr><td colspan="${store?4:6}" class="empty">Tidak ada SKU pada pilihan ini.</td></tr>`}</tbody></table></div>
  <div class="pager"><span class="small muted">${n(d.total_filtered?g.offset+1:0)}–${n(Math.min(g.offset+50,d.total_filtered))} dari ${n(d.total_filtered)} SKU</span><div class="row">${btn('← Sebelumnya','gcov-prev','outline')}${btn('Berikutnya →','gcov-next','outline')}</div></div></details>`;
 if(!live&&g.keSku){g.keSku=false;$('#cakSku')?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth'})}
 if(live){const w=$('.cak-tabel')?.closest('.tablewrap');if(w)w.scrollLeft=keepX;scrollTo(0,keepY);markFresh()}
 return true;
}
/* ---------- v96: progres semua toko untuk akun Master ----------
   Satu permintaan ringan untuk semua toko (progres_toko), diperbarui paling cepat 1 menit sekali dan hanya selama layar ini terlihat.
   Angkanya memakai aturan yang sama dengan halaman tiap toko. */
let semuaAda=null,semuaData=null,semuaT=0; // semuaAda false = SQL 096 belum dijalankan
const diSemua=()=>state.me&&state.page==='coverage'&&isAdmin()&&state.cov.semua!==false&&!state.cov.skipMode;
function semuaNanti(ms){clearTimeout(semuaT);semuaT=setTimeout(async()=>{
 if(!diSemua())return;
 if(document.hidden||serverSibuk()||modalOpen()||$('#appSheet')||document.activeElement?.matches('select,input'))return semuaNanti(15000);
 semuaData=null;try{await silently(()=>semuaToko({live:true}))}catch{semuaNanti(120000)}
},ms)}
async function semuaToko({live=false}={}){
 const seq=++gcovSeq,stale=()=>seq!==gcovSeq||!diSemua();covLiveStop();
 if(!semuaData||Date.now()-semuaData.at>45000){
  const t0=Date.now();let d;
  try{d=await rpc('progres_toko')}catch(ex){if(!rpcMissing(ex,'progres_toko'))throw ex;semuaAda=false;state.online=true;return stale()}
  semuaAda=true;semuaData={at:Date.now(),lama:Date.now()-t0,d};
 }
 if(stale())return true;
 semuaNanti(Math.min(300000,Math.max(60000,semuaData.lama*40)));
 const L=semuaData.d.toko.map(t=>{const g=t.grand,o={...t,buka:!!g&&g.beres<g.pos||Number(g?.submit)>0};if(g){o.p=gcovPct(g.sudah,t.inventory);o.a=g.sku?g.tally/g.sku:null;o.q=Number(g.sistem)>0?Math.max(0,1-(Number(g.kurang)+Number(g.lebih))/g.sistem):null}return o});
 const mulai=t=>t.grand.jadwal<t.grand.pos?1:0,buka=L.filter(t=>t.buka).sort((a,b)=>mulai(b)-mulai(a)||a.p-b.p||a.name.localeCompare(b.name)),usai=L.filter(t=>t.grand&&!t.buka),tanpa=L.filter(t=>!t.grand);
 const J=(k,l=buka)=>l.reduce((v,t)=>v+Number(t.grand[k]||0),0),inv=buka.reduce((v,t)=>v+Number(t.inventory),0),sku=J('sku'),kur=J('kurang'),leb=J('lebih'),sis=J('sistem');
 const pt=t=>t.partial?`<small class="muted">Partial SO: ${n(t.partial.so)} jadwal${Number(t.partial.total)?`, ${n(t.partial.isi)} dari ${n(t.partial.total)} item`:''}</small>`:'';
 const baris=t=>{const g=t.grand,st=!t.buka?`Selesai ${fmtDate(g.sampai)}`:g.beres===g.pos?'Semua pos Submit, menunggu validasi':[`${n(g.beres)} dari ${n(g.pos)} pos selesai`,Number(g.jalan)?`${n(g.jalan)} menghitung`:'',Number(g.jadwal)?`${n(g.jadwal)} belum mulai`:''].filter(Boolean).join(', ');
  return `<div class="pos-baris"><button class="pos-utama toko-baris" data-act="cov-gabungan" data-store="${escapeHTML(t.code)}"><span class="toko-nama"><b>${escapeHTML(t.name)}</b><small>${st}</small>${pt(t)}</span>
   <span class="pos-maju">${rel([[t.p,t.p===100?'r-baik':'r-isi']])}<small><b>${n(g.sudah)}</b> dari ${n(t.inventory)} SKU, ${n(g.pcs)} pcs</small></span><b class="pos-persen">${t.p}%</b>
   <span class="toko-nilai"><span>SKU <b>${t.a==null?'—':accP({tally:Number(g.tally),dinilai:Number(g.sku)})}</b></span><span>QTY <b>${t.q==null?'—':PA(t.q)}</b></span>${Number(g.kurang)||Number(g.lebih)?`<small>kurang ${n(g.kurang)}, lebih ${n(g.lebih)} pcs</small>`:''}</span></button></div>`};
 const kartu=(cls,jdl,v,teks,besar,ket)=>`<article class="nilai ${cls}">${ring(100*v,teks)}<div class="nilai-isi"><h4>${jdl}</h4><p><b>${besar}</b> ${ket}</p></div></article>`,y=scrollY;
 const daftar=l=>`<div class="pos-daftar">${l.map(baris).join('')}</div>`,p=gcovPct(J('sudah'),inv);
 $('#content').innerHTML=`${covTabsHTML('GRAND')}<div class="cak-kepala"><div class="cak-pilih"><select class="input select" data-change="cov-store" aria-label="Toko">${covToko('*')}</select><span class="muted small">Diperbarui ${new Date(semuaData.at).toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'})}, otomatis tiap menit</span></div></div>
 ${buka.length?`<section class="card cak-utama ${live?'':'masuk'}"><div class="cak-atas"><div class="cak-besar"><b>${p}<i>%</i></b><div><h3>${n(J('sudah'))} dari ${n(inv)} SKU sudah dihitung</h3><p>${n(buka.length)} toko sedang Grand SO. ${n(J('beres'))} dari ${n(J('pos'))} pos selesai, ${n(J('pcs'))} pcs terhitung.</p></div></div></div>${rel([[p,'c-sebagian']],'raksasa')}</section>
 ${sku?`<section class="nilai-dua">${kartu('n-sku','Akurasi SKU sementara, semua toko',J('tally')/sku,accP({tally:J('tally'),dinilai:sku}),`${n(sku-J('tally'))} SKU selisih`,`dari ${n(sku)} SKU yang sudah dihitung`)}${sis?kartu('n-qty','Akurasi QTY sementara, semua toko',Math.max(0,1-(kur+leb)/sis),PA(Math.max(0,1-(kur+leb)/sis)),`${n(kur+leb)} pcs selisih`,`kurang ${n(kur)}, lebih ${n(leb)} pcs`):''}</section>`:''}
 <section class="card"><div class="card-head"><div><h3>Progres per toko</h3><p class="muted small">Yang sudah mulai dan paling tertinggal di atas. Klik satu toko untuk melihat pos dan SKU-nya.</p></div></div>${daftar(buka)}</section>`:'<div class="card empty"><b>Tidak ada Grand SO yang sedang berjalan.</b></div>'}
 ${usai.length?`<details class="card bukatutup" data-lipat="usaiBuka" ${state.cov.g.usaiBuka||!buka.length?'open':''}><summary><h3>Grand SO terakhir sudah selesai</h3><span class="muted small">${n(usai.length)} toko</span><i class="bt-ikon"></i></summary>${daftar(usai)}</details>`:''}
 ${tanpa.length?`<p class="muted small">Belum pernah Grand SO: ${tanpa.map(t=>`${escapeHTML(t.name)}${t.partial?` (Partial ${n(t.partial.so)} jadwal)`:''}`).join(', ')}.</p>`:''}`;
 if(live){scrollTo(0,y);markFresh()}
 return true;
}
CHG['cak-putaran']=async el=>{gcovReset({cycle:'ALL'});state.cov.g.put=Number(el.value)||null;await showGrandCov()};
ACT['cov-gabungan']=async el=>{Object.assign(state.cov,{store:el.dataset.store,tab:'GRAND',skipMode:false,semua:false});gcovReset({cycle:'ALL'});state.page='coverage';await render()};
let s79State=null; // false = SQL 079 belum dijalankan
async function showGrandAll({live,stale,list,head,store}){
 const c=state.cov,g=c.g;let d;
 try{d=await rpc('grand_all',{p_store:c.store,p_so:g.team||null,p_filter:g.filter,p_search:g.search,p_offset:g.offset,p_limit:50});s79State=true}
 catch(ex){if(!rpcMissing(ex,'grand_all'))throw ex;s79State=false;state.online=true;if(!stale()){gcovReset({cycle:''});return showGrandCov()}return}
 if(stale())return;
 if(g.team&&!d.so.some(x=>x.id===g.team)){gcovReset();return showGrandCov()}
 if(live&&(covTyping()||modalOpen()||$('#appSheet'))){if(covLive)covLive.sig='';return}
 g.data=d;
 if(s78State!==false&&d.status==='COUNTING')covLiveStart('ALL');else covLiveStop();
 const no=new Map([...(g.peers||[]),...(g.open||[])].map(r=>[r.id,r.no])),nm=x=>no.get(x.id)||`Grand SO ${fmtDate(x.planned_date)}`;
 const so=d.so.map(x=>({...x,key:x.id,name:nm(x),pos:[],acc:x})).sort((a,b)=>a.name.localeCompare(b.name)),a=d.semua,done=a.total-a.kosong,p=a.fin?100:gcovPct(done,a.total),pick=so.find(x=>x.key===g.team);
 const sub82=so.filter(x=>['SUBMITTED','APPROVED'].includes(x.status)).length;
 const buka=new Set(list.map(r=>r.id)),sch=list.filter(r=>r.status==='SCHEDULED').length,cnt={...d.summary,LUAR:d.luar};
 const num=(l,v,sub,cls='')=>`<div class="gcov-num ${cls}"><small>${l}</small><b>${v}</b><span>${sub}</span></div>`;
 const tile=(v,cls)=>`<button class="cov-tile ${cls} ${g.filter===v?'on':''}" data-act="gcov-filter" data-v="${v}" aria-pressed="${g.filter===v}"><small>${GCOV_LABEL[v]}</small><b>${n(cnt[v])}</b></button>`;
 const st=x=>x.isi==='LUAR'?'<span class="chip gray">Di luar semua Grand SO</span>':x.reason===G61_NOTE?chip('RECOUNT','Dihitung 0 saat Submit'):x.st==='TUNGGU'?chip('COUNTING','Menunggu tim lain'):x.st==='BELUM'?chip('BELUM','Belum diisi'):chip(x.st);
 const row=t=>gcovRowHTML(t,g,true,false,t.key?`<div class="gcov-act"><span class="sch-st">${chip(t.status,CYC_LAB[t.status]||'Approved')}${t.fin&&t.status!=='APPROVED'&&t.status!=='SUBMITTED'?'<small class="pt-ok">✓ semua tim selesai, belum di-Submit</small>':''}</span>${buka.has(t.key)?btn('Buka tim & POS SO ini','gcov-sch','outline sm',{id:t.key}):''}</div>`:'');
 const keepX=live?$('.gcov-table')?.closest('.tablewrap')?.scrollLeft||0:0,keepY=scrollY;
 $('#content').innerHTML=head(`${gcovCycleHTML(list,g,'Grand SO',true)}
   <input id="gcovSearch" class="input grow" placeholder="Cari nama item" value="${escapeHTML(g.search)}"/>${btn('Cari','gcov-find','outline')}${btn('↺ Reset','gcov-reset','ghost sm')}`)+`
 ${grandRencanaHTML(list,Number(d.inventory))}
 <div class="card" id="gcovAll">
  <div class="gcov-nums">${num('SKU di inventory toko',n(d.inventory),`${n(d.luar)} di luar semua Grand SO ${Number(d.luar)?(nb64State!==false&&list.some(r=>r.status==='COUNTING')?'<button class="link-btn" data-act="nb-all-so">Lihat &amp; masukkan</button>':'<button class="link-btn" data-act="gcov-filter" data-v="LUAR">Lihat</button>'):''}`)}${num('Item di semua SO',n(a.total),`gabungan ${n(so.length)} SO${sub82?`, ${n(sub82)} sudah Submit`:''}${cekSkuBtn(d,a.total,so.map(x=>x.key))}`)}${num('Sudah diisi',n(done),a.fin?'semua tim sudah selesai':`${p}% dari semua Grand SO`,'g')}${num('Belum diisi',n(a.kosong),gcovSubKosong(a,`${n(a.total-a.kosong-a.lengkap)} SKU baru sebagian kolom`),'a')}${num('Selisih',n(a.selisih),'dari SKU yang selesai dihitung','o')}</div>
  ${accHTML({semua:a,menunggu:d.menunggu,at:d.at,version:d.version},d)}
  <h4 class="gcov-h">Progres per SO Schedule dan posisi hitung <small class="muted">klik SO untuk melihat SKU-nya, klik posisi untuk melihat yang belum terisi</small></h4>
  <div class="gcov-rows">${[{...a,key:'',label:`Semua Grand SO (${n(so.length)} SO)`,pos:[],acc:a},...so].map(row).join('')}</div>
  ${sch?`<p class="small muted">${n(sch)} Grand SO masih terjadwal dan belum ikut dijumlahkan.</p>`:''}
  <h4 class="gcov-h">Daftar SKU · ${pick?escapeHTML(pick.name):'Semua Grand SO'}${g.filter.startsWith('NO_')||g.filter==='LUAR'?` · ${GCOV_LABEL[g.filter]}`:''}</h4>
  <div class="cov-tiles">${tile('ALL','')}${tile('EMPTY','a')}${tile('PART','b')}${tile('DONE','g')}${tile('SELISIH','o')}</div>
  <div class="cov-more"><label class="small muted" for="gcovMore">Filter lain</label><select id="gcovMore" class="input select" data-change="gcov-more"><option value="">Pilih…</option>${[...(canManage()&&a.stok!=null?['EMPTY_STOK']:[]),'TALLY','TUNGGU','AUTO0','LUAR'].map(v=>`<option value="${v}" ${g.filter===v?'selected':''}>${GCOV_LABEL[v]} (${n(cnt[v])})</option>`).join('')}</select>
   ${pick||g.filter!=='ALL'?btn('Tampilkan semua SKU','gcov-reset','ghost sm'):''}</div>
  <div class="tablewrap"><table class="gcov-table"><thead><tr><th>Item &amp; Warna</th><th>Status</th><th>SO / Tim</th><th>Hitungan</th><th class="num">Total</th></tr></thead><tbody>
  ${d.items.map(x=>`<tr data-gsku="${escapeHTML(x.sku)}"><td class="nm">${nameBadge(x.name,x.category)}</td><td>${st(x)}</td><td class="small">${x.so?`<span class="mono" style="white-space:nowrap">${escapeHTML(no.get(x.so)||'Grand SO')}</span>${x.team?` <span class="team-tag">${escapeHTML(x.team)}</span>`:''}`:'<span class="muted">—</span>'}</td><td class="small">${gcovQty(x)}</td><td class="num">${x.total==null?'—':n(x.total)}</td></tr>`).join('')||`<tr><td colspan="5" class="empty">Tidak ada item "${GCOV_LABEL[g.filter]}"${g.search?` dengan nama "${escapeHTML(g.search)}"`:''}.</td></tr>`}
  </tbody></table></div>
  <div class="pager"><span class="small muted">${n(d.total_filtered?g.offset+1:0)}–${n(Math.min(g.offset+50,d.total_filtered))} dari ${n(d.total_filtered)} item</span><div class="row">${btn('← Sebelumnya','gcov-prev','outline')}${btn('Berikutnya →','gcov-next','outline')}</div></div>
 </div>`;
 if(live){const w=$('.gcov-table')?.closest('.tablewrap');if(w)w.scrollLeft=keepX;scrollTo(0,keepY);markFresh()}
}
async function showGrandCov({live=false}={}){
 const seq=++gcovSeq,stale=()=>seq!==gcovSeq||state.page!=='coverage'||state.cov.tab==='ITEM'||state.cov.skipMode;
 const c=state.cov,g=c.g,store=state.me.role==='store';
 // Ganti tim, filter, halaman, atau cari: daftar SO yang baru dimuat dipakai lagi.
 const reuse=!!g.open&&g.openStore===c.store&&(live||Date.now()-(g.openAt||0)<60000);
 const awal=!live&&s91State!==false&&c.tab!=='PARTIAL'&&(!g.cycle||g.cycle==='ALL')?cakMinta():null; // bersamaan dengan daftar SO
 const semua=reuse?null:assignNo(await listSO({store:c.store,open:true})).filter(r=>r.store_code===c.store);
 const open=reuse?g.open:semua.filter(r=>OPEN_ST.includes(r.status));
 if(stale())return;g.open=open;g.openStore=c.store;if(semua)g.peers=semua;if(!reuse)g.openAt=Date.now();
 // Pertama dibuka: tab yang punya SO berjalan, Grand didahulukan.
 if(!c.tab){const has=(t,f)=>open.some(r=>soTypeOf(r)===t&&f(r)),run=r=>r.status!=='SCHEDULED';c.tab=has('GRAND',run)?'GRAND':has('PARTIAL',run)?'ITEM':'GRAND';if(c.tab==='ITEM')return showCoverage()}
 const tl=c.tab==='GRAND'?'Grand SO':'Partial SO',list=open.filter(r=>soTypeOf(r)===c.tab);
 // v79: beberapa Grand SO yang berjalan bersamaan adalah satu kegiatan, jadi dibuka gabungannya dulu.
 if(c.tab==='GRAND'&&s91State!==false&&(!g.cycle||g.cycle==='ALL'||!list.some(r=>r.id===g.cycle))){if(await cakupanGabungan({live,stale,list,awal}))return;if(stale())return}
 const gab91=c.tab==='GRAND'&&s91State===true;
 const banyak=!gab91&&c.tab==='GRAND'&&s79State!==false&&list.filter(r=>r.status!=='SCHEDULED').length>1;
 if(banyak&&!list.some(r=>r.id===g.cycle)&&g.cycle!=='ALL')gcovReset({cycle:'ALL'});
 if(g.cycle==='ALL'&&!banyak)g.cycle='';
 if(g.cycle!=='ALL'&&!list.some(r=>r.id===g.cycle))gcovReset({cycle:(list.find(r=>r.status!=='SCHEDULED')||list[0])?.id||''});
 const head=body=>`${covTabsHTML()}${gab91?`<div class="crumb">${btn('← Semua pos','gcov-sch','ghost',{id:'ALL'})}</div>`:''}<div class="card filter-card"><div class="filters">
   ${store?`<span class="chip blue">${escapeHTML(labelStore(c.store))}</span>`:`<select class="input select" data-change="cov-store" aria-label="Toko">${covToko(c.store)}</select>`}${body}</div></div>${c.tab==='GRAND'&&s91State===false&&canManage()?'<div class="note warning small">Cakupan gabungan satu halaman belum aktif. Jalankan SQL <b>202612310092_akurasi_dan_cepat.sql</b> di Supabase, lalu Refresh.</div>':''}${c.tab==='GRAND'&&!gab91?satuSlot():''}`;
 if(c.tab==='GRAND'&&!gab91)requestAnimationFrame(()=>silently(paintSatu).catch(()=>{}));
 if(!g.cycle){covLiveStop();$('#content').innerHTML=head('')+`<div class="card empty">Belum ada ${tl} yang terjadwal atau berjalan di ${escapeHTML(labelStore(c.store)||c.store)}.</div>`;return}
 if(g.cycle==='ALL')return showGrandAll({live,stale,list,head,store});
 const marksReq=c.tab==='GRAND'?g65Marks(g.cycle):Promise.resolve({});
 // Mencari, ganti filter atau halaman: daftar SO Schedule yang masih baru dipakai lagi (live tetap memperbaruinya).
 const schReq=g.live&&g.liveStore===c.store&&(live||Date.now()-g.liveAt<30000)?null:s78Load(c.store);
 const grand=c.tab==='GRAND';
 if(g.filter==='TUNGGU'&&(!grand||g67State===false))g.filter='ALL';
 const own=grand&&g67State&&ACC_FILTERS.has(g.filter); // daftar selisih/tally/menunggu memakai penilaian live
 const key=[g.cycle,g.team,g.filter,g.search,g.offset].join('|'),sch=list.find(r=>r.id===g.cycle)?.status==='SCHEDULED';
 const askAcc=x=>g67Rpc('grand_accuracy',{p_cycle:g.cycle,p_team:g.team,...x});
 // v70: angka akurasi dan daftar SKU diminta bersamaan. Status baris yang sudah pernah tampil ikut diminta sekaligus.
 const known=!own&&g.rowKey===key?g.rowSkus:null;
 const accReq=grand&&g67State!==false&&!sch?askAcc(own?{p_filter:g.filter,p_search:g.search,p_offset:g.offset,p_limit:50}:known?{p_skus:known}:{}).then(v=>({v}),ex=>({ex})):null;
 const d=await g62Rpc({p_cycle:g.cycle,p_team:g.team,p_filter:own?'ALL':g.filter,p_search:own?'':g.search,p_offset:own?0:g.offset,p_limit:own?1:50});
 if(stale())return;
 let acc=null;
 if(accReq){const z=await accReq;if(z.ex&&own)throw z.ex;acc=z.v||null}
 if(stale())return;
 if(reuse&&d&&d.status!==open.find(r=>r.id===g.cycle)?.status){g.openAt=0;g.open=null;return showGrandCov()} // sudah Submit / Recount: muat ulang daftar SO
 if(d&&acc){
  if(own){d.items=acc.items;d.total_filtered=acc.total_filtered}
  else d.items.forEach(x=>{const t=acc.status_item[x.sku];if(t){x.st=t.st;x.total=t.total}});
  Object.assign(d.summary,acc.ringkas);d.selisih=acc.semua.selisih;d.teams.forEach(t=>{const v=acc.tim[t.key];if(v){t.acc=v;t.selisih=v.selisih}});
 }
 // Saat baru dibuka sidiknya kosong, jadi cek pertama menyamakan data sekali tanpa terlihat.
 if(schReq){const v=await schReq;if(stale())return;g.live=v;g.liveStore=c.store;g.liveAt=Date.now()}
 const jalan=st=>['COUNTING','RECOUNT'].includes(st);
 if(d&&(s78State?list.some(r=>jalan(r.status)):grand&&g67State&&jalan(d.status)))covLiveStart(g.cycle);else covLiveStop();
 if(d&&!own){g.rowKey=key;g.rowSkus=d.items.map(x=>x.sku)}
 if(!d){$('#content').innerHTML=head('')+'<div class="card"><div class="note warning">Cakupan per tim belum aktif. Admin perlu menjalankan SQL <b>202612280061_grand_isi_ringan.sql</b> lalu <b>202612280062_cakupan_per_pos.sql</b> di Supabase, lalu Refresh.</div></div>';return}
 if(g.team&&!d.teams.some(t=>t.key===g.team)){gcovReset();return showGrandCov()} // tim diganti / dipindah
 g.data=d;const marks=await marksReq;if(stale())return;
 d.teams.forEach(t=>{t.mark=marks[t.key];t.fin=!!t.mark?.valid});
 const allFin=d.teams.length>0&&d.teams.every(t=>t.fin),posFin=Object.fromEntries(POS.map(([k])=>{const o=d.teams.filter(t=>t.pos.includes(k));return [k,o.length>0&&o.every(t=>t.fin)]}));
 const canMark=c.tab==='GRAND'&&g65State!==false&&['COUNTING','RECOUNT'].includes(d.status);
 const s=d.summary,team=d.teams.find(t=>t.key===g.team),run=d.status!=='SCHEDULED',done=d.total-d.kosong,p=allFin?100:gcovPct(done,d.total);
 const cnt={...s,LUAR:d.luar},s0={PART:d.total-d.kosong-d.lengkap};
 const tile=(v,cls)=>`<button class="cov-tile ${cls} ${g.filter===v?'on':''}" data-act="gcov-filter" data-v="${v}" aria-pressed="${g.filter===v}"><small>${GCOV_LABEL[v]}</small><b>${n(cnt[v])}</b></button>`;
 const more=[...(grand&&canManage()&&d.stok!=null?['EMPTY_STOK']:[]),'TALLY',...(acc?['TUNGGU']:[]),...(c.tab==='GRAND'?['AUTO0']:[]),'LUAR'];
 const num=(l,v,sub,cls='')=>`<div class="gcov-num ${cls}"><small>${l}</small><b>${v}</b><span>${sub}</span></div>`;
 const luarBtn=Number(d.luar)>0&&nb64State!==false?`<button class="link-btn" data-act="nb-open" data-id="${escapeHTML(g.cycle)}">Lihat${['SCHEDULED','COUNTING'].includes(d.status)?' &amp; tambahkan':''}</button>`:'';
 const qty=x=>{const f=POS.filter(([k])=>x[k]!=null&&Number(x[k])!==0).map(([k,l])=>`${l} <b>${n(x[k])}</b>`);return f.join(' · ')||(POS.some(([k])=>x[k]!=null)?'0':'—')};
 const st=x=>x.isi==='LUAR'?'<span class="chip gray">Di luar SO ini</span>':x.reason&&x.reason===G61_NOTE?chip('RECOUNT','Dihitung 0 saat Submit'):x.st==='TUNGGU'?chip('COUNTING','Menunggu tim lain'):x.st==='TALLY'||x.st==='SELISIH'?chip(x.st):x.isi==='EMPTY'?chip('BELUM','Belum diisi'):x.total==null?chip('COUNTING','Sebagian kolom'):chip(x.status);
 if(live&&(covTyping()||modalOpen()||$('#appSheet'))){if(covLive)covLive.sig='';return} // sedang dipakai: coba lagi 5 detik berikutnya
 const keepX=live?$('.gcov-table')?.closest('.tablewrap')?.scrollLeft||0:0,keepY=scrollY;
 $('#content').innerHTML=head(`${gcovCycleHTML(list,g,tl,banyak||gab91)}
   <input id="gcovSearch" class="input grow" placeholder="Cari nama item" value="${escapeHTML(g.search)}"/>${btn('Cari','gcov-find','outline')}${btn('↺ Reset','gcov-reset','ghost sm')}`)+`${gab91?'':`<div id="covSch">${schHTML()}</div>`}${grand?grandRencanaHTML(list,Number(d.inventory),g.cycle):''}
 <div class="card">
  <div class="so-kepala"><div>${ring(run?p:0,run?p+'%':'—',run?p===100?'baik':'':'kosong')}<div><h3>${run?`${n(done)} dari ${n(d.total)} SKU sudah diisi`:`${n(d.total)} SKU, SO belum dimulai`}</h3><p>${d.teams.length?`${n(d.teams.length)} tim / PIC`:'Tidak dibagi per tim'}${run&&Number(d.kosong)?`. ${gcovSubKosong(d,`${n(d.kosong)} SKU belum diisi`)}`:''}</p></div></div><div class="so-luar">${Number(d.luar)?`<span>${n(d.luar)} SKU inventory tidak ada di SO ini</span> ${luarBtn}`:'<span>Semua SKU inventory ada di SO ini</span>'}${run&&grand?cekSkuBtn(d,d.total,[g.cycle]):''}</div></div>
  ${canMark&&allFin?notSubmittedHTML(btn('Buka Counting','count-open','primary',{store:c.store,cycle:g.cycle})):''}
  ${run&&grand?accHTML(acc,d):''}
  <h4 class="gcov-h">Progres per Tim / POS dan posisi hitung <small class="muted">${run?'klik tim untuk melihat SKU-nya, klik posisi untuk melihat yang belum terisi':'progres muncul setelah SO dimulai'}</small></h4>
  <div class="gcov-rows">${[{key:'',name:'',pos:[],total:d.total,kosong:d.kosong,selisih:d.selisih,isi:d.isi,stok:d.stok,stok_isi:d.stok_isi,isi_stok:d.isi_stok,fin:allFin,posFin,acc:acc?.semua},...d.teams].map(t=>gcovRowHTML(t,g,run,canMark)).join('')}</div>
  ${d.teams.length?'':'<p class="small muted">SO ini tidak dibagi per tim. Pembagian diatur di Create Schedule (Bagi per Tim / POS) atau lewat Bagi kolom per tim di Counting.</p>'}
  <h4 class="gcov-h">Daftar SKU${team?` · ${escapeHTML(team.name||'Tanpa tim')}`:''}${g.filter.startsWith('NO_')?` · ${GCOV_LABEL[g.filter]}`:''}</h4>
  <div class="cov-tiles">${tile('ALL','')}${tile('EMPTY','a')}${tile('PART','b')}${tile('DONE','g')}${tile('SELISIH','o')}</div>
  <div class="cov-more"><label class="small muted" for="gcovMore">Filter lain</label><select id="gcovMore" class="input select" data-change="gcov-more"><option value="">Pilih…</option>${more.map(v=>`<option value="${v}" ${g.filter===v?'selected':''}>${GCOV_LABEL[v]} (${n(cnt[v])})</option>`).join('')}</select>
   ${team||g.filter!=='ALL'?btn('Tampilkan semua SKU','gcov-reset','ghost sm'):''}</div>
  <div class="tablewrap"><table class="gcov-table"><thead><tr><th>Item &amp; Warna</th><th>Status</th><th>Tim</th><th>Hitungan</th><th class="num">Total</th></tr></thead><tbody>
  ${d.items.map(x=>`<tr data-gsku="${escapeHTML(x.sku)}"><td class="nm">${nameBadge(x.name,x.category)}</td><td>${st(x)}</td><td>${x.team?`<span class="team-tag">${escapeHTML(x.team)}</span>`:'<span class="muted">—</span>'}</td><td class="small">${qty(x)}</td><td class="num">${x.total==null?'—':n(x.total)}</td></tr>`).join('')||`<tr><td colspan="5" class="empty">Tidak ada item "${GCOV_LABEL[g.filter]}"${g.search?` dengan nama "${escapeHTML(g.search)}"`:''}.</td></tr>`}
  </tbody></table></div>
  <div class="pager"><span class="small muted">${n(d.total_filtered?g.offset+1:0)}–${n(Math.min(g.offset+50,d.total_filtered))} dari ${n(d.total_filtered)} item</span><div class="row">${btn('← Sebelumnya','gcov-prev','outline')}${btn('Berikutnya →','gcov-next','outline')}</div></div>
 </div>`;
 if(live){const w=$('.gcov-table')?.closest('.tablewrap');if(w)w.scrollLeft=keepX;scrollTo(0,keepY);markFresh()}
 // Status live untuk baris yang baru sebagian terisi menyusul setelah halaman tampil.
 const miss=acc&&!own?d.items.filter(x=>!acc.status_item[x.sku]&&x.isi!=='LUAR'&&(x.isi!=='EMPTY'||d.teams.some(t=>t.fin))&&x.total==null):[];
 if(miss.length)silently(()=>askAcc({p_skus:miss.map(x=>x.sku)})).then(z=>{
  if(!z||stale())return;
  const tr=new Map($$('tr[data-gsku]').map(el=>[el.dataset.gsku,el]));
  miss.forEach(x=>{const t=z.status_item[x.sku],el=tr.get(x.sku);if(!t||!el)return;x.st=t.st;x.total=t.total;el.children[1].innerHTML=st(x);el.lastElementChild.textContent=x.total==null?'—':n(x.total)});
 }).catch(()=>{});
}
const G61_NOTE='Kosong saat Submit, dihitung 0'; // sama dengan tsi_so_g61_note() di SQL 061
/* ---------- v63: barang baru — cek kenapa tidak terbaca, dan masukkan ke SO yang sudah dibuat ---------- */
let nb63State=null; // null = belum dicoba, false = SQL 063 belum dijalankan
async function nb63Rpc(name,args){
 if(nb63State===false)return null;
 try{const d=await rpc(name,args);nb63State=true;return d}
 catch(ex){if(g51Missing(ex)){nb63State=false;state.online=true;return null}throw ex}
}
const NB_SQL='Jalankan SQL 202612280063_barang_baru.sql di Supabase, lalu Refresh.';
async function nb63Inv(store){const d=await nb63Rpc('item_check',{p_store:store,p_search:''});return d?{...d,store}:null}
const nbWhen=t=>new Date(t).toLocaleString('id-ID',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
function nbInvHTML(b){
 const v=b.inv;if(!v||v.store!==b.store)return '';
 const old=!v.uploaded_at||Date.now()-new Date(v.uploaded_at)>864e5;
 return `<div class="note ${old?'warning':'info'} small nb-inv"><span><b>Inventory terakhir di-upload: ${v.uploaded_at?nbWhen(v.uploaded_at):'belum pernah'}</b> (${n(v.inventory)} item${b.catList?`, ${n(namedCats(b).length)} kategori`:''}). Barang yang masuk ke Moka sesudah itu belum terbaca. Upload Inventory dulu.</span>${btn('Cek barang','nb-check','outline sm',{store:b.store,so:b.type})}</div>`;
}
function nbModal(id,title,sub,body,foot=''){
 $('#'+id)?.remove();
 const ov=document.createElement('div');ov.id=id;ov.className='modal-bg';
 ov.innerHTML=`<div class="modal nb-modal"><div class="modal-head"><div><h3>${title}</h3><p>${sub}</p></div><button class="x" data-act="g54-close" data-id="${id}" title="Tutup">×</button></div><div class="nb-body">${body}</div><div class="modal-foot">${foot}<button class="btn outline" data-act="g54-close" data-id="${id}">Tutup</button></div></div>`;
 document.body.appendChild(ov);return ov;
}
const nbSoName=x=>`${(x.so_type||x.type)==='PARTIAL'?'Partial':'Grand'} SO ${fmtDate(x.planned_date||x.date)}`;
const NB_STATUS={SCHEDULED:'terjadwal',COUNTING:'sedang dihitung',RECOUNT:'recount',SUBMITTED:'menunggu validasi'};
function nbWhy(x,type){
 const list=x.so||[],so=list.map(s=>`${nbSoName(s)} (${NB_STATUS[s.status]||s.status})`).join(', '),partial=list.some(s=>s.type==='PARTIAL');
 const cat=String(x.category||'').trim()?'':' Kategori kosong: tidak muncul di pilihan kategori.';
 const at=so?`Sudah masuk ${so}.`:'Belum masuk SO mana pun yang sedang jalan.',grand='<span class="chip green"><i></i>Grand SO: bisa</span>';
 if(type==='GRAND')return `${grand}<div class="small muted">${escapeHTML(at+cat)}</div>`;
 const p=partial?['orange','Partial: sudah di SO lain']:x.eligible?['green','Partial: bisa']:['gray','Partial: tunggu putaran'];
 const wait=partial||x.eligible?'':` Partial menunggu item lain karena item ini ${x.rounds?`sudah SO ${n(x.rounds)}×`:'tercatat selesai/dilewati'}. Grand SO tidak terpengaruh.`;
 return `${grand} <span class="chip ${p[0]}"><i></i>${p[1]}</span><div class="small muted">${escapeHTML(at+wait+cat)}</div>`;
}
ACT['nb-check']=async el=>{
 const store=el.dataset.store||state.store,type=el.dataset.so||'';
 const ov=nbModal('nbCheck','Cek Barang',`${escapeHTML(labelStore(store))}${type==='GRAND'?' · Grand SO':''}`,`<form class="toolbar" id="nbForm"><input id="nbQ" class="input grow" maxlength="120" placeholder="Nama barang, misalnya: vest hitam" autocomplete="off"/><button class="btn primary">Cek</button></form><div id="nbOut" class="small muted">Ketik sebagian nama barang yang tidak terbaca.</div>`);
 $('#nbQ').focus();
 ov.querySelector('form').addEventListener('submit',async e=>{
  e.preventDefault();const q=$('#nbQ').value.trim(),out=$('#nbOut'),old=()=>$('#nbQ')?.value.trim()!==q;if(!q){out.textContent='Ketik sebagian nama barang yang tidak terbaca.';return}
  try{
   out.textContent='Memeriksa…';const d=await nb63Rpc('item_check',{p_store:store,p_search:q});if(old())return;
   if(!d){out.textContent=NB_SQL;return}
   out.innerHTML=d.total?`<p>${n(d.total)} barang ditemukan${d.total>d.items.length?`, tampil ${n(d.items.length)} pertama`:''}. Inventory ${d.uploaded_at?nbWhen(d.uploaded_at):'—'}.</p>${d.items.map(x=>`<div class="nb-item"><div><b>${escapeHTML(x.name)}</b><small>${escapeHTML(x.category||'(Tanpa kategori)')} · stok sistem ${n(x.ending)}</small></div><div>${nbWhy(x,type)}</div></div>`).join('')}`
    :`<div class="note warning"><b>"${escapeHTML(q)}" tidak ada di inventory aplikasi.</b> File terakhir di-upload ${d.uploaded_at?nbWhen(d.uploaded_at):'—'}. Pastikan barang sudah masuk ke outlet ini di Moka dan stoknya tidak minus, lalu ekspor dan Upload Inventory lagi.</div>`;
  }catch(ex){out.textContent=ex.message}
 });
};
// Setelah upload: SO toko ini yang belum memuat sebagian item inventory
async function nbStoreCard(){
 const store=state.store;if(!store||!$('#nbStore'))return;
 const list=await nb63Rpc('new_items_store',{p_store:store});
 const box=$('#nbStore');if(!box||state.store!==store||!list)return;
 box.innerHTML=`<div class="card"><div class="card-head"><h3>Barang baru di SO yang sudah dibuat</h3>${btn('Cek barang','nb-check','outline',{store})}</div>${list.length?`<p class="small muted">SO ini dibuat sebelum barangnya ada di inventory, jadi barangnya belum ikut.</p>${list.map(x=>`<div class="nb-item"><div><b>${nbSoName(x)}</b><small>${NB_STATUS[x.status]||x.status}</small></div><div>${btn(`Lihat ${n(x.count)} item`,'nb-open','primary sm',{id:x.cycle_id})}</div></div>`).join('')}`:'<p class="small muted">Semua item inventory yang sesuai cakupan sudah masuk ke SO yang berjalan dan terjadwal.</p>'}</div>`;
}
/* ---------- v64: semua item inventory yang belum masuk SO, beserta sebab dan tim tujuannya ---------- */
let nb64State=null; // null = belum dicoba, false = SQL 064 belum dijalankan
async function nb64Rpc(name,args){
 if(nb64State===false)return null;
 try{const d=await rpc(name,args);nb64State=true;return d}
 catch(ex){if(g51Missing(ex)){nb64State=false;state.online=true;return null}throw ex}
}
const NB_WHY={COCOK:'Sesuai pembagian',TANPA_KATEGORI:'Kategori kosong di Moka',KATEGORI:'Kategorinya tidak dipilih',WARNA:'Warnanya tidak dipilih',TERKUNCI:'Terkunci putaran Partial',SO_LAIN:'Sudah di SO lain'};
const nbOut=w=>['TANPA_KATEGORI','KATEGORI','WARNA'].includes(w);
// sos = pilihan SO tujuan bila dibuka dari "Semua Grand SO"
async function nbOutOpen(id,d,sos=null){
 const name=nbSoName(d),teams=d.teams||[],sub=`${escapeHTML(labelStore(d.store_code))} · ${sos?'Semua Grand SO':name}`,can=x=>d.open&&(x.why==='COCOK'||nbOut(x.why));
 if(!d.total){nbModal('nbAdd','Barang baru',sub,`<div class="note info">${d.di_lain?'Semua item inventory toko sudah ada di Grand SO yang berjalan.':'Semua item inventory toko sudah ada di SO ini.'} Bila ada barang yang tidak terbaca, periksa dengan Cek barang.</div>`,btn('Cek barang','nb-check','outline',{store:d.store_code,so:d.so_type}));return}
 const picked=new Map(d.items.filter(x=>d.open&&x.why==='COCOK').map(x=>[x.sku,x]));let list=d.items,found=d.found;
 const ov=nbModal('nbAdd',`${n(d.total)} item belum masuk SO`,sub,
  `${d.open?'<p class="small muted">Centang item yang ikut dihitung. Hitungan yang sudah diisi tidak berubah.</p>':'<div class="note warning">SO ini sudah di-Submit, jadi item tidak bisa ditambahkan lagi.</div>'}
  ${d.di_lain?`<p class="small muted">${n(d.di_lain)} item lain tidak ditawarkan karena sudah ada di Grand SO yang lain.</p>`:''}${sos?.length>1?`<label class="nb-team">Masukkan ke SO <select id="nbSo" class="input select">${sos.map(s=>`<option value="${escapeHTML(s.id)}" ${s.id===id?'selected':''}>${escapeHTML(s.no)}</option>`).join('')}</select></label>`:''}
  ${d.total>12?'<form class="toolbar" id="nbFind"><input id="nbFindQ" class="input grow" maxlength="120" placeholder="Cari nama atau kategori" autocomplete="off"/><button class="btn outline">Cari</button></form>':''}
  ${d.open?'<label class="nb-all"><input type="checkbox" id="nbAll"/> <b>Pilih semua yang tampil</b></label>':''}<div id="nbList"></div>`,
  d.open?`${teams.length?`<label class="nb-team" hidden>Tim untuk item di luar pembagian <select id="nbTeam" class="input select"><option value="">Pilih tim</option>${teams.map(t=>`<option>${escapeHTML(t)}</option>`).join('')}</select></label>`:''}<button class="btn primary" id="nbSave">Masukkan ke SO</button>`:'');
 const save=$('#nbSave');
 const paint=()=>{
  const ok=list.filter(can),k=ok.filter(x=>picked.has(x.sku)).length,all=$('#nbAll');
  if(all){all.checked=!!ok.length&&k===ok.length;all.indeterminate=k>0&&k<ok.length;all.disabled=!ok.length}
  if(save){const t=$('#nbTeam')?.closest('label');if(t)t.hidden=![...picked.values()].some(x=>nbOut(x.why));save.disabled=!picked.size;save.textContent=`Masukkan ${n(picked.size)} item ke SO`}
 };
 const draw=()=>{
  $('#nbList').innerHTML=`${found>list.length?`<p class="small muted">Tampil ${n(list.length)} dari ${n(found)} item. Cari nama atau kategori untuk mempersempit.</p>`:''}${list.map(x=>`<label class="nb-item"><div>${can(x)?`<input type="checkbox" name="nbSku" value="${escapeHTML(x.sku)}" ${picked.has(x.sku)?'checked':''}/> `:''}<b>${escapeHTML(x.name)}</b><small>${escapeHTML(String(x.category||'').trim()||'(Tanpa kategori)')} · stok sistem ${n(x.ending)}</small></div><div class="small">${x.why==='COCOK'?(x.team?'Masuk ke '+escapeHTML(x.team):NB_WHY.COCOK):NB_WHY[x.why]||''}</div></label>`).join('')||'<div class="empty small">Tidak ada item yang cocok.</div>'}`;
  paint();
 };
 draw();
 ov.querySelector('#nbFind')?.addEventListener('submit',async e=>{e.preventDefault();const q=$('#nbFindQ').value.trim();try{const r=await nb64Rpc('out_items',{p_cycle:id,p_search:q});if(r&&ov.isConnected&&$('#nbFindQ').value.trim()===q){list=r.items;found=r.found;draw()}}catch(ex){toast(ex.message,true)}});
 $('#nbSo')?.addEventListener('change',async e=>{const to=e.target.value;e.target.disabled=true;try{const r=await nb64Rpc('out_items',{p_cycle:to,p_search:''});if(r&&ov.isConnected){ov.remove();await nbOutOpen(to,r,sos)}}catch(ex){toast(ex.message,true);e.target.value=id;e.target.disabled=false}});
 ov.addEventListener('change',e=>{
  const put=(x,on)=>on?picked.set(x.sku,x):picked.delete(x.sku);
  if(e.target.id==='nbAll')list.filter(can).forEach(x=>put(x,e.target.checked));
  else if(e.target.name==='nbSku')put(list.find(x=>x.sku===e.target.value),e.target.checked);
  else return;
  ov.querySelectorAll('[name="nbSku"]').forEach(c=>{c.checked=picked.has(c.value)});paint();
 });
 save?.addEventListener('click',async()=>{
  const team=$('#nbTeam')?.value||'';
  if(teams.length&&!team&&[...picked.values()].some(x=>nbOut(x.why))){toast('Pilih tim untuk item di luar pembagian.',true);$('#nbTeam').focus();return}
  save.disabled=true;
  try{const o=await nb64Rpc('put_items',{p_cycle:id,p_skus:[...picked.keys()],p_team:team});
   ov.remove();toast(`${n(o.added)} item dimasukkan ke ${sos?.find(s=>s.id===id)?.no||name}${o.added<picked.size?`. ${n(picked.size-o.added)} lainnya sudah ada di SO`:''}.`);await refreshDashboard();await render();
  }catch(ex){toast(ex.message,true);paint()}
 });
}
// Form jadwal Grand: sisa item yang belum masuk pilihan / tim mana pun
async function nbLeft(b,info){
 if(b.type!=='GRAND'||b.scopeMode==='ALL'||!Number(info.count))return null;
 const teams=b.scopeMode==='TEAMS';
 return nb64Rpc('scope_left',{p_store:b.store,p_rule:teams?null:ruleOf(b.scope,b.stats,b),p_teams:teams?teamsPayload(b):null}).catch(()=>null);
}
function nbLeftHTML(b){
 const l=b.left;if(!l?.total)return '';
 return `<div class="note warning small nb-inv"><span><b>${n(l.total)} item inventory belum masuk ${b.scopeMode==='TEAMS'?'tim mana pun':'pilihan ini'}</b> dan tidak akan ikut di-SO.</span>${btn('Lihat item','nb-left','outline sm')}</div>`;
}
ACT['nb-left']=async()=>{
 const b=state.builder,l=b?.left;if(!l?.total)return;
 const teams=b.scopeMode==='TEAMS'?b.teams:null,all=l.total<=l.items.length;
 const ov=nbModal('nbLeft',`${n(l.total)} item belum masuk jadwal`,escapeHTML(labelStore(b.store)),`${all?'':`<p class="small muted">Tampil ${n(l.items.length)} pertama. Centang dulu kategori yang kurang di form.</p>`}${l.items.map(x=>`<div class="nb-item"><div><b>${escapeHTML(x.name)}</b><small>${escapeHTML(String(x.category||'').trim()||'(Tanpa kategori)')} · stok sistem ${n(x.ending)}</small></div><div class="small">${NB_WHY[x.why]||''}</div></div>`).join('')}`,
  all?`${teams?`<select id="nbLeftTeam" class="input select" aria-label="Tim">${teams.map((t,i)=>`<option value="${i}">${escapeHTML(t.name||'Tim '+(i+1))}</option>`).join('')}</select>`:''}<button class="btn primary" id="nbLeftAdd">Masukkan ${n(l.total)} item${teams?' ke tim ini':''}</button>`:'');
 $('#nbLeftAdd')?.addEventListener('click',async()=>{
  const scope=teams?b.teams[Number($('#nbLeftTeam').value)]?.scope:b.scope;if(state.builder!==b||!scope)return;
  l.items.forEach(x=>scope.skus.add(x.sku));ov.remove();skuChanged();
 });
};
ACT['nb-open']=async el=>{
 const id=el.dataset.id,out=await nb64Rpc('out_items',{p_cycle:id,p_search:''});
 if(out)return nbOutOpen(id,out);
 const d=await nb63Rpc('new_items',{p_cycle:id});
 if(!d)throw Error(NB_SQL);
 const name=nbSoName({so_type:d.so_type,planned_date:[...(state.sch.rows||[]),...(state.count.cycles||[])].find(r=>r.id===id)?.planned_date});
 if(!d.total){nbModal('nbAdd','Barang baru',`${escapeHTML(labelStore(d.store_code))} · ${name}`,`<div class="note info">Tidak ada barang baru untuk SO ini. Bila ada barang yang tidak terbaca, periksa dengan Cek barang.</div>`,btn('Cek barang','nb-check','outline',{store:d.store_code,so:d.so_type}));return}
 const all=d.total>d.items.length;
 const ov=nbModal('nbAdd',`${n(d.total)} barang belum masuk SO`,`${escapeHTML(labelStore(d.store_code))} · ${name}`,
  `<p class="small muted">Hitungan yang sudah diisi tidak berubah.${all?` Tampil ${n(d.items.length)} pertama; tombol di bawah memasukkan semuanya.`:' Hapus centang barang yang tidak perlu ikut.'}</p>${all?'':'<label class="nb-all"><input type="checkbox" id="nbAll" checked/> <b>Pilih semua</b></label>'}${d.items.map(x=>`<label class="nb-item"><div>${all?'':`<input type="checkbox" name="nbSku" value="${escapeHTML(x.sku)}" checked/> `}<b>${escapeHTML(x.name)}</b><small>${escapeHTML(x.category||'(Tanpa kategori)')}${x.team?' · '+escapeHTML(x.team):''}</small></div><div class="small">stok sistem ${n(x.ending)}</div></label>`).join('')}`,
  `<button class="btn primary" id="nbSave">Masukkan ke SO</button>`);
 const boxes=[...ov.querySelectorAll('[name="nbSku"]')],save=$('#nbSave'),paint=()=>{const k=all?d.total:boxes.filter(x=>x.checked).length;save.textContent=`Masukkan ${n(k)} barang ke SO`;save.disabled=!k;const a=$('#nbAll');if(a){a.checked=k===boxes.length;a.indeterminate=k>0&&k<boxes.length}};
 paint();ov.addEventListener('change',e=>{if(e.target.id==='nbAll')boxes.forEach(x=>{x.checked=e.target.checked});paint()});
 save.addEventListener('click',async()=>{
  save.disabled=true;
  try{const o=await nb63Rpc('add_items',{p_cycle:id,p_skus:all?null:boxes.filter(x=>x.checked).map(x=>x.value)});
   ov.remove();toast(`${n(o.added)} barang dimasukkan ke ${name}.`);await refreshDashboard();await render();
  }catch(ex){toast(ex.message,true);paint()}
 });
};
/* ---------- v84: kenapa jumlah SKU inventory berbeda dengan SKU di Grand SO ----------
   SO menyimpan daftar item saat dimulai. Upload inventory sesudahnya mengganti seluruh isi inventory, tetapi baris SO
   (termasuk yang sudah dihitung) tidak pernah dihapus. Pemeriksaan ini hanya membaca data. */
const cekSkuBtn=(d,total,ids)=>ids.length&&(Number(d.inventory)!==Number(total)||Number(d.luar)>0)?` <button class="link-btn" data-act="sku-cek" data-ids="${escapeHTML(ids.join(','))}">${Number(total)>Number(d.inventory)?`${n(total-d.inventory)} lebih banyak, kenapa?`:Number(total)<Number(d.inventory)?`${n(d.inventory-total)} lebih sedikit, kenapa?`:'Cek perbedaannya'}</button>`:'';
ACT['sku-cek']=async el=>{
 const store=state.cov.store,g=state.cov.g,ids=el.dataset.ids.split(','),dt=g.data||{},total=Number(dt.semua?.total??dt.total)||0;
 let c=null;try{c=await rpc('grand_cek_sku',{p_store:store,p_cycles:ids})}catch(ex){if(!rpcMissing(ex,'grand_cek_sku'))throw ex;state.online=true}
 const inv=c?c.inventory:Number(dt.inventory)||0,luar=c?c.luar:Number(dt.luar)||0,masuk=c?c.baris:total,lebih=masuk-(inv-luar);
 const no=new Map([...(g.peers||[]),...(g.open||[])].map(r=>[r.id,r.no])),row=(l,v,ket='')=>`<div class="nb-item"><div><b>${l}</b>${ket?`<small>${ket}</small>`:''}</div><div><b>${v}</b></div></div>`;
 const daftar=(judul,list,jml,sub)=>jml?`<details><summary><b>${judul} (${n(jml)})</b></summary>${list.map(x=>`<div class="nb-item"><div><b>${escapeHTML(x.name)}</b><small>${escapeHTML(x.category||'(Tanpa kategori)')}</small></div><div class="small">${sub(x)}</div></div>`).join('')}${jml>list.length?`<p class="small muted">Tampil ${n(list.length)} pertama. Unduh CSV untuk daftar yang lebih lengkap.</p>`:''}</details>`:'';
 const isi=c?row('Ada di Grand SO, tidak ada di inventory terbaru','+ '+n(c.hilang),`${n(c.hilang_isi)} sudah dihitung dan tetap tersimpan. Pada SO yang masih dihitung, stok sistemnya bisa terbaca 0, jadi muncul sebagai selisih lebih.`)+row('Tercatat di lebih dari satu Grand SO','+ '+n(c.dobel),'Dihitung sekali di setiap SO.'):row('Ada di Grand SO tetapi tidak ada di inventory terbaru, atau tercatat di beberapa Grand SO','+ '+n(lebih),`${Number(dt.dobel)?`${n(dt.dobel)} SKU di antaranya tercatat di beberapa SO. `:''}Rinciannya tampil setelah Admin menjalankan SQL 202612310084_cek_sku_grand.sql di Supabase.`);
 const ov=nbModal('skuCek','Kenapa jumlah SKU berbeda?',escapeHTML(labelStore(store)),
  `<p class="small muted">Grand SO memakai daftar item saat SO dimulai. Upload inventory sesudahnya mengganti daftar inventory, tetapi item di SO tidak dihapus.${c?.uploaded_at?` Upload terakhir ${nbWhen(c.uploaded_at)}${c.mulai?`, Grand SO pertama dimulai ${nbWhen(c.mulai)}`:''}.`:''}</p>
  ${row('SKU di inventory sekarang',n(inv))}${row('Belum masuk Grand SO','− '+n(luar),'Barang baru, ganti nama, atau kategorinya tidak dipilih. Bisa dimasukkan lewat tombol di samping jumlah "di luar".')}${isi}${row('SKU masuk Grand SO','= '+n(masuk))}
  ${c?.mirip?`<div class="note warning small"><b>${n(c.mirip)} item kemungkinan sama</b>, hanya penulisan namanya berbeda antara SO dan inventory. Periksa daftarnya sebelum memasukkan item supaya tidak dihitung dua kali.</div>`:''}
  ${c?daftar('Tidak ada di inventory terbaru',c.items_hilang.slice(0,200),c.hilang,x=>`${escapeHTML(no.get(x.so)||'Grand SO')} · ${x.isi?'<b>sudah dihitung</b>':'belum diisi'}${x.mirip?`<br>mirip: ${escapeHTML(x.mirip)}`:''}`)+daftar('Belum masuk Grand SO',c.items_luar.slice(0,200),c.luar,x=>x.mirip?`mirip: ${escapeHTML(x.mirip)}`:'belum masuk'):''}`,
  `${c&&(c.hilang||c.luar)?'<button class="btn dark" id="skuCsv">Unduh CSV</button>':''}`);
 ov.querySelector('#skuCsv')?.addEventListener('click',()=>baSaveFile(csvTeks([['Keterangan','Nama Item','Kategori','No SO','Sudah dihitung','Nama mirip'],...c.items_hilang.map(x=>['Di Grand SO, tidak ada di inventory terbaru',x.name,x.category,no.get(x.so)||'',x.isi?'YA':'TIDAK',x.mirip||'']),...c.items_luar.map(x=>['Di inventory, belum masuk Grand SO',x.name,x.category,'','',x.mirip||''])]),`CEK_SKU_${store}_${iso(new Date())}.csv`,'text/csv;charset=utf-8'));
};
/* ---------- v80: dari "Semua Grand SO": masukkan item yang belum ada di Grand SO mana pun, dan rapikan SKU dobel ---------- */
let s80State=null; // false = SQL 080 belum dijalankan
async function s80Dobel(jalan=false){
 try{const d=await rpc('grand_dobel',{p_store:state.cov.store,p_jalan:jalan});s80State=true;return d}
 catch(ex){if(!rpcMissing(ex,'grand_dobel'))throw ex;s80State=false;state.online=true;throw Error('Jalankan SQL 202612300080_item_grand_tidak_dobel.sql dulu.')}
}
ACT['nb-all-so']=async()=>{
 const g=state.cov.g,store=state.cov.store,sos=(g.open||[]).filter(r=>soTypeOf(r)==='GRAND'&&r.status==='COUNTING').map(r=>({id:r.id,no:r.no}));
 if(!sos.length)return;
 const cocok=await nb63Rpc('new_items_store',{p_store:store}).catch(()=>null)||[];
 const best=cocok.filter(x=>sos.some(s=>s.id===x.cycle_id)).sort((a,b)=>b.count-a.count)[0]?.cycle_id||sos[0].id;
 const d=await nb64Rpc('out_items',{p_cycle:best,p_search:''});
 // SQL 080 belum ada: daftar lama masih memuat item SO lain, jadi cukup tampilkan daftarnya tanpa memasukkan
 if(!d||d.version<80){Object.assign(g,{filter:'LUAR',offset:0});await showGrandCov();if(d&&canManage())toast('Jalankan SQL 202612300080_item_grand_tidak_dobel.sql dulu untuk memasukkan item dari sini.',true);return}
 await nbOutOpen(best,d,sos);
};
/* ---------- v94: item yang belum masuk jadwal Grand mana pun: jadikan jadwal tambahan yang terpisah, atau masukkan ke jadwal yang ada ---------- */
// v095: daftar ini punya fungsi ringan sendiri (SQL 095), tidak lagi menghitung ulang seluruh cakupan toko.
let s95State=null;
async function luarMinta(store,q,off){
 if(s95State!==false){
  try{const d=await rpc('item_luar',{p_store:store,p_search:q,p_offset:off,p_limit:2000});s95State=true;return d}
  catch(ex){if(!rpcMissing(ex,'item_luar'))throw ex;s95State=false;state.online=true}
 }
 return rpc('grand_cakupan',{p_store:store,p_putaran:null,p_so:null,p_filter:'LUAR',p_search:q,p_offset:off,p_limit:200});
}
async function jadwalTambahan(store,tgl,nm,skus){
 if(s95State!==false){
  try{return await rpc('jadwal_tambahan',{p_store:store,p_date:tgl,p_notes:nm,p_skus:skus})}
  catch(ex){if(!rpcMissing(ex,'jadwal_tambahan'))throw ex;s95State=false;state.online=true}
 }
 const a={p_store:store,p_date:tgl,p_start:null,p_end:null,p_notes:nm,p_rule:{categories:[],colors:{},skus},p_teams:null};
 if(g59State!==false)try{return await rpc('grand_schedule_save',{p_cycle:null,...a})}catch(ex){if(!g51Missing(ex))throw ex;g59State=false;state.online=true}
 return rpc('schedule_create',{...a,p_type:'GRAND'});
}
// v104: form yang sama dengan SO Schedule. Tanpa SQL 104, form singkat yang lama tetap dipakai.
ACT['luar-baru']=async el=>{
 if(s104State===false)s104State=null; // SQL 104 mungkin baru dijalankan
 const b0={store:el.dataset.store};if(!await isiMuat(b0))return ACT['luar-jadwal'](el);
 openBuilder('GRAND',null,{store:b0.store,luar:true,dari:state.page,isi:b0.isi});
};
ACT['luar-ke-ada']=async()=>{const store=state.builder?.store;closeBuilder();await ACT['luar-jadwal']({dataset:{store,ada:'1'}})};
ACT['luar-jadwal']=async el=>{
 const store=el.dataset.store;let d;
 try{d=await luarMinta(store,'',0)}catch(ex){if(!rpcMissing(ex,'grand_cakupan'))throw ex;state.online=true;if(state.page==='coverage')return ACT['nb-all-so']();throw Error('Jalankan SQL 202612310091_cakupan_gabungan.sql dulu.')}
 const total=Number(d.luar)||0,nama=escapeHTML(labelStore(store));
 if(!total){nbModal('luarBox','Semua item sudah masuk jadwal',nama,'<div class="note info">Tidak ada item inventory yang tertinggal dari jadwal Grand SO.</div>');return}
 const sos=assignNo(await listSO({store,open:true})).filter(r=>r.store_code===store&&soTypeOf(r)==='GRAND'&&(r.status==='COUNTING'||r.status==='SCHEDULED'&&!grandAllItems(r))).sort((a,b)=>(a.status==='COUNTING'?0:1)-(b.status==='COUNTING'?0:1)||a.no.localeCompare(b.no));
 const tim=r=>Array.isArray(r?.team_map)?r.team_map.map(t=>t.name).filter(Boolean):[];
 const pilih=new Map();let list=d.items||[],q='',tuju='BARU',ada=total;
 const ov=nbModal('luarBox',`${n(total)} item belum masuk jadwal`,nama,`
  <div class="luar-tuju" role="radiogroup" aria-label="Tujuan item">
   <label><input type="radio" name="luarT" value="BARU" checked/><span><b>Buat jadwal tambahan</b><small>Jadwal Grand SO baru yang terpisah</small></span></label>
   <label class="${sos.length?'':'mati'}"><input type="radio" name="luarT" value="ADA" ${sos.length?'':'disabled'}/><span><b>Masukkan ke jadwal yang ada</b><small>${sos.length?`${n(sos.length)} jadwal bisa ditambah`:'Tidak ada jadwal yang masih bisa ditambah'}</small></span></label>
  </div>
  <div class="luar-isi" id="luarBaru"><label>Tanggal SO<input type="date" id="luarTgl" class="input" value="${iso(new Date())}"/></label><label>Nama tim atau catatan<input id="luarNm" class="input" maxlength="120" value="Jadwal tambahan"/></label></div>
  <div class="luar-isi" id="luarAda" hidden><label>Jadwal tujuan<select id="luarSo" class="input select">${sos.map(r=>`<option value="${escapeHTML(r.id)}">${escapeHTML(r.no)} · ${escapeHTML(tim(r).join(', ')||r.notes||r.pic||CYC_LAB[r.status])}</option>`).join('')}</select></label><label id="luarTimL" hidden>Tim<select id="luarTim" class="input select"></select></label></div>
  <form class="toolbar" id="luarCari"><input id="luarQ" class="input grow" maxlength="120" placeholder="Cari nama atau kategori" autocomplete="off"/><button class="btn outline">Cari</button></form>
  <label class="nb-all"><input type="checkbox" id="luarSemua"/> <b id="luarSemuaL"></b></label><div id="luarList"></div>`,'<button class="btn primary" id="luarGo"></button>');
 const go=$('#luarGo'),paint=()=>{
  const k=list.filter(x=>pilih.has(x.sku)).length,a=$('#luarSemua');a.checked=!!list.length&&k===list.length;a.indeterminate=k>0&&k<list.length;
  $('#luarSemuaL').textContent=q?`Pilih ${n(ada)} item yang cocok`:`Pilih semua ${n(ada)} item`;
  go.disabled=!pilih.size;go.textContent=tuju==='BARU'?`Buat jadwal ${n(pilih.size)} item`:`Masukkan ${n(pilih.size)} item`;
  ov.querySelectorAll('[name="luarSku"]').forEach(c=>{c.checked=pilih.has(c.value)});
 },draw=()=>{
  $('#luarList').innerHTML=`${ada>Math.min(200,list.length)?`<p class="small muted">Tampil ${n(Math.min(200,list.length))} dari ${n(ada)} item. Pilih semua tetap mencakup seluruhnya.</p>`:''}${list.slice(0,200).map(x=>`<label class="luar-item"><input type="checkbox" name="luarSku" value="${escapeHTML(x.sku)}"/><span><b>${escapeHTML(x.name)}</b><small>${escapeHTML(String(x.category||'').trim()||'(Tanpa kategori)')}</small></span></label>`).join('')||'<div class="empty small">Tidak ada item yang cocok.</div>'}`;paint();
 },tujuan=()=>{
  tuju=ov.querySelector('[name="luarT"]:checked').value;$('#luarBaru').hidden=tuju!=='BARU';$('#luarAda').hidden=tuju!=='ADA';
  const t=tim(sos.find(r=>r.id===$('#luarSo').value)),l=$('#luarTimL'),x=$('#luarTim');l.hidden=!t.length;
  if(x.dataset.k!==t.join('|')){x.dataset.k=t.join('|');x.innerHTML=`<option value="">Pilih tim</option>${t.map(v=>`<option>${escapeHTML(v)}</option>`).join('')}`}
  paint();
 };
 if(el.dataset.ada&&sos.length)ov.querySelector('[name="luarT"][value="ADA"]').checked=true;
 draw();tujuan();
 $('#luarCari').addEventListener('submit',async e=>{e.preventDefault();const c=$('#luarQ').value.trim();try{const v=await luarMinta(store,c,0);if(!ov.isConnected||$('#luarQ').value.trim()!==c)return;q=c;list=v.items||[];ada=Number(v.total_filtered??v.found)||(c?list.length:total);draw()}catch(ex){showErr(ex)}});
 ov.addEventListener('change',async e=>{
  const el=e.target;
  if(el.name==='luarT'||el.id==='luarSo')return tujuan();
  if(el.name==='luarSku'){el.checked?pilih.set(el.value,1):pilih.delete(el.value);return paint()}
  if(el.id!=='luarSemua')return;
  if(!el.checked){list.forEach(x=>pilih.delete(x.sku));return paint()}
  el.disabled=true;
  try{while(list.length<ada){const v=await luarMinta(store,q,list.length),b=v.items||[];if(!ov.isConnected)return;if(!b.length)break;list=list.concat(b)}list.forEach(x=>pilih.set(x.sku,1));draw()}
  catch(ex){showErr(ex)}finally{el.disabled=false;paint()}
 });
 go.addEventListener('click',async()=>{
  const skus=[...pilih.keys()];if(!skus.length)return;
  const lama=go.textContent;go.disabled=true;go.textContent='Menyimpan…';
  try{
   if(tuju==='ADA'){
    const so=sos.find(r=>r.id===$('#luarSo').value),t=$('#luarTim').value;
    if(tim(so).length&&!t){$('#luarTim').focus();throw Error('Pilih tim yang akan menghitung item ini.')}
    const o=await batchRpc('put_items',skus,c=>({p_cycle:so.id,p_skus:c,p_team:t}),'added','Memasukkan',150);
    ov.remove();toast(`${n(o.done)} item dimasukkan ke ${so.no}. Hitungan yang sudah diisi tidak berubah.`);
   }else{
    const tgl=$('#luarTgl').value,nm=$('#luarNm').value.trim();if(!tgl)throw Error('Isi tanggal SO.');
    const o=await jadwalTambahan(store,tgl,nm||'Jadwal tambahan',skus);
    if(!o?.cycle_id)throw Error('Server belum mengonfirmasi jadwal. Periksa SO Schedule sebelum mengulang.');
    ov.remove();state.sch.folders={...state.sch.folders,[store]:true};state.sch.justCreated={id:o.cycle_id,store,date:tgl};typeTabs().sch='GRAND';
    const no=assignNo(await listSO({store,open:true}).catch(()=>[])).find(r=>r.id===o.cycle_id)?.no||'Jadwal tambahan';
    nbModal('luarOk','Jadwal tambahan dibuat',nama,`<div class="note success"><b>${escapeHTML(no)}</b> berisi ${n(o.scope_count||skus.length)} item.${Number(o.dilewati)?` ${n(o.dilewati)} item dilewati karena baru saja masuk jadwal lain.`:''} Klik Proses di SO Schedule untuk mulai menghitung.</div>`,`<button class="btn primary" data-act="luar-buka" data-store="${escapeHTML(store)}">Buka SO Schedule</button>`);
   }
   await render();
  }catch(ex){showErr(ex);if(go.isConnected){go.disabled=false;go.textContent=lama}}
 });
};
ACT['luar-buka']=async el=>{$('#luarOk')?.remove();state.sch.store=el.dataset.store;state.page='schedule';await render()};
ACT['dobel-open']=async()=>{
 const d=await s80Dobel(),g=state.cov.g,no=new Map([...(g.peers||[]),...(g.open||[])].map(r=>[r.id,r.no])),nm=x=>escapeHTML(no.get(x)||'Grand SO');
 const ov=nbModal('dobelBox',`${n(d.dobel)} SKU ada di lebih dari satu Grand SO`,escapeHTML(labelStore(state.cov.store)),
  `${d.boleh?`<div class="note info"><b>${n(d.boleh)} baris bisa dikeluarkan.</b> Baris ini ditambahkan setelah SO berjalan, masih kosong, dan itemnya tetap ada di Grand SO lain. Angka yang sudah diisi tidak berubah.</div>${d.so.map(x=>`<div class="nb-item"><div><b>${nm(x.id)}</b><small>sisa ${n(x.tetap)} SKU sesudah dirapikan</small></div><div>keluarkan ${n(x.n)}</div></div>`).join('')}<details><summary class="small">Lihat daftar item</summary>${d.items.map(x=>`<div class="nb-item"><div><b>${escapeHTML(x.name)}</b></div><div class="small">${nm(x.so)}</div></div>`).join('')}${d.boleh>d.items.length?`<p class="small muted">Tampil ${n(d.items.length)} pertama.</p>`:''}</details>`:'<div class="note info">Tidak ada baris dobel yang aman dikeluarkan otomatis.</div>'}${d.sisa?`<p class="small muted">${n(d.sisa)} SKU dobel dibiarkan karena sudah ada angkanya atau memang termasuk pembagian beberapa SO.</p>`:''}`,
  d.boleh?`<button class="btn primary" id="dobelGo">Keluarkan ${n(d.boleh)} baris dobel</button>`:'');
 $('#dobelGo')?.addEventListener('click',async e=>{
  const b=e.currentTarget;b.disabled=true;
  try{const o=await s80Dobel(true);ov.remove();toast(`${n(o.dikeluarkan)} baris dobel dikeluarkan. Hitungan yang sudah diisi tidak berubah.`);await render()}
  catch(ex){toast(ex.message,true);b.disabled=false}
 });
};
ACT['cov-tab']=async el=>{state.cov.tab=el.dataset.v;if(el.dataset.v!=='GRAND')state.cov.semua=false;covClearSelection();await showCoverage()};
ACT['gcov-open']=async el=>{Object.assign(state.cov,{store:state.store,tab:isGrandCount()?'GRAND':'PARTIAL',skipMode:false,semua:false});gcovReset({cycle:el.dataset.id});state.page='coverage';await render()};
CHG['gcov-cycle']=async el=>{gcovReset({cycle:el.value});await showGrandCov()};
ACT['gcov-team']=async el=>{const g=state.cov.g,k=el.dataset.key||'';g.team=g.team===k?'':k;g.offset=0;g.skuBuka=undefined;if(g.filter==='LUAR'||g.filter.startsWith('NO_'))g.filter='ALL';await showGrandCov()};
ACT['gcov-pos']=async el=>{const g=state.cov.g,f='NO_'+el.dataset.pos,k=el.dataset.key||'',same=g.team===k&&g.filter===f;Object.assign(g,{team:k,filter:same?'ALL':f,offset:0,skuBuka:undefined});await showGrandCov()};
ACT['gcov-filter']=async el=>{Object.assign(state.cov.g,{filter:el.dataset.v,offset:0,skuBuka:true,keSku:!el.closest('#cakSku')});await showGrandCov()};
CHG['gcov-more']=async el=>{Object.assign(state.cov.g,{filter:el.value||'ALL',offset:0});await showGrandCov()};
ACT['gcov-find']=async()=>{Object.assign(state.cov.g,{search:$('#gcovSearch').value.trim(),offset:0});await showGrandCov()};
ACT['gcov-reset']=async()=>{gcovReset({skuBuka:true});await showGrandCov()};
ACT['gcov-prev']=async()=>{const g=state.cov.g;g.offset=Math.max(0,g.offset-50);await showGrandCov()};
ACT['gcov-next']=async()=>{const g=state.cov.g;if(!g.data||g.offset+50>=g.data.total_filtered)return;g.offset+=50;await showGrandCov()};
/* ---------- v44: Lewati barang sederhana untuk akun toko sendiri ---------- */
const SKIP_REASONS=[
 ['TIDAK_TERSEDIA','Barang tidak tersedia secara fisik di toko'],
 ['BELUM_DITERIMA','Item terdaftar tetapi belum pernah diterima toko'],
 ['TIDAK_DIJUAL','Item tidak dijual atau tidak disimpan di toko'],
 ['LAINNYA','Alasan lain (tulis di keterangan)']
];
function covSkipUiUpdate(){
 const c=state.cov,count=c.skipSelected?.size||0;
 const x=$('#covSkipPicked');if(x)x.textContent=`${n(count)} item dipilih`;
 const b=$('#covSkipConfirm');if(b){b.disabled=count===0;b.textContent=`Konfirmasi Lewati ${n(count)} Item`;}
 const page=$('[data-change="cov-skip-page-check"]');
 if(page)page.checked=!!(c.skipData?.items?.length && c.skipData.items.every(x=>c.skipSelected.has(x.item_key)));
}
async function showSkipWizard(){
 const live=viewTicket();
 const c=state.cov;
 if(!canSkipStore())throw Error('Fitur Lewati hanya untuk Admin atau akun Store.');
 if(state.me.role==='store')c.store=state.me.store_code;
 c.skipSelected=c.skipSelected||new Map();c.skipReason=c.skipReason||'TIDAK_TERSEDIA';
 const d=await rpc('skip_candidates',{p_store:c.store,p_search:c.skipSearch||'',p_offset:c.skipOffset||0,p_limit:50});
 if(d?.version!==44)throw Error('Jalankan migrasi SQL 041 sebelum menggunakan fitur Lewati untuk Store.');
 c.skipData=d;
 const opt=SKIP_REASONS.map(([code,label])=>`<option value="${code}" ${c.skipReason===code?'selected':''}>${label}</option>`).join('');
 const selCount=c.skipSelected.size;
 live();$('#content').innerHTML=`<div class="row" style="justify-content:space-between;margin-bottom:12px"><div><h2 style="margin:0 0 5px">Lewati Barang Tidak Ada</h2><p class="small muted" style="margin:0">${escapeHTML(labelStore(c.store))} · Selesaikan cakupan tanpa mengisi hitungan fisik</p></div>${btn('Kembali ke Cakupan Item','cov-skip-back','outline')}</div>
 <div class="card cov-skip-wizard">
  <div class="cov-skip-steps"><div><b>1</b> Cari dan centang item tidak ada</div><div><b>2</b> Pilih alasan</div><div><b>3</b> Konfirmasi Lewati</div></div>
  <div class="note info">Hanya menampilkan item dengan <b>stok sistem 0</b>, memenuhi syarat cakupan, dan <b>tidak masuk SO aktif</b>. Lewati tidak mengubah stok, hasil Counting, akurasi, atau BA. Pilihan ditandai dalam riwayat aktivitas.</div>
  <div class="row cov-skip-search"><input id="covSkipSearch" class="input grow" placeholder="Cari nama item / warna" value="${escapeHTML(c.skipSearch||'')}" />${btn('Cari Item','cov-skip-find','outline')}${btn('Pilih semua halaman','cov-skip-page','outline')}${btn(`Pilih semua hasil (${n(d.total_filtered)})`,'cov-skip-all','outline')}${btn('Kosongkan Pilihan','cov-skip-clear','outline')}</div>
  <div class="row cov-skip-meta"><span><b>${n(d.total_available)} item</b> bisa dilewati di toko ini</span><span>${n(d.total_filtered)} sesuai pencarian</span><b id="covSkipPicked">${n(selCount)} item dipilih</b></div>
  <div class="tablewrap"><table class="cov-skip-table"><thead><tr><th style="width:58px"><input type="checkbox" data-change="cov-skip-page-check" aria-label="Pilih semua item pada halaman" ${(d.items||[]).length>0&&(d.items||[]).every(x=>c.skipSelected.has(x.item_key))?'checked':''}/></th><th>Nama Item &amp; Warna</th><th>Kategori</th><th>Stok Sistem</th></tr></thead><tbody>${(d.items||[]).map(x=>`<tr><td><input type="checkbox" data-change="cov-skip-pick" value="${escapeHTML(x.item_key)}" data-name="${escapeHTML(x.item_name)}" ${c.skipSelected.has(x.item_key)?'checked':''} aria-label="Pilih ${escapeHTML(x.item_name)}" /></td><td class="nm"><b>${escapeHTML(x.item_name)}</b></td><td>${escapeHTML(x.category||'—')}</td><td class="num">0</td></tr>`).join('')||'<tr><td colspan="4" class="empty">Tidak ada item yang bisa dilewati untuk pencarian ini. Item yang masih berstok atau masuk SO aktif tidak ditampilkan.</td></tr>'}</tbody></table></div>
  <div class="pager"><span class="small muted">${n(d.total_filtered?c.skipOffset+1:0)}–${n(Math.min((c.skipOffset||0)+50,d.total_filtered))} dari ${n(d.total_filtered)} item</span><div class="row">${btn('← Sebelumnya','cov-skip-prev','outline')}${btn('Berikutnya →','cov-skip-next','outline')}</div></div>
  <div class="cov-skip-reason"><label for="covSkipReason"><b>Alasan barang dilewati</b></label><select id="covSkipReason" class="input select" data-change="cov-skip-reason">${opt}</select><label class="small" for="covSkipNote">Catatan tambahan (opsional, wajib untuk Alasan lain)</label><textarea id="covSkipNote" class="input" rows="2" maxlength="450" placeholder="Contoh: barang belum pernah masuk ke toko sejak buka cabang">${escapeHTML(c.skipNote||'')}</textarea></div>
  <div class="row cov-skip-actions"><span class="small muted">Periksa pilihan Anda. Pilihan bisa lintas halaman; lebih dari 50 item diproses otomatis per paket 50.</span><button id="covSkipConfirm" class="btn primary" data-act="cov-skip-submit" ${selCount?'':'disabled'}>Konfirmasi Lewati ${n(selCount)} Item</button></div>
 </div>`;
}
ACT['cov-skip-open']=async()=>{const c=state.cov;c.skipMode=true;c.skipOffset=0;c.skipSearch='';c.skipSelected=new Map();await showSkipWizard()};
ACT['cov-skip-back']=async()=>{state.cov.skipMode=false;await showCoverage()};
ACT['cov-skip-find']=async()=>{const c=state.cov;c.skipSearch=$('#covSkipSearch')?.value.trim()||'';c.skipOffset=0;await showSkipWizard()};
ACT['cov-skip-prev']=async()=>{const c=state.cov;c.skipOffset=Math.max(0,(c.skipOffset||0)-50);await showSkipWizard()};
ACT['cov-skip-next']=async()=>{const c=state.cov;if(c.skipOffset+50>=Number(c.skipData?.total_filtered||0))return;c.skipOffset+=50;await showSkipWizard()};
CHG['cov-skip-pick']=el=>{const c=state.cov;if(el.checked)c.skipSelected.set(el.value,el.dataset.name);else c.skipSelected.delete(el.value);covSkipUiUpdate()};
CHG['cov-skip-page-check']=async el=>{const c=state.cov;for(const x of c.skipData?.items||[]){if(!el.checked)c.skipSelected.delete(x.item_key);else c.skipSelected.set(x.item_key,x.item_name);}await showSkipWizard()};
ACT['cov-skip-page']=async()=>{const c=state.cov;for(const x of c.skipData?.items||[])c.skipSelected.set(x.item_key,x.item_name);await showSkipWizard()};
ACT['cov-skip-all']=async()=>{
 const c=state.cov,total=Number(c.skipData?.total_filtered||0);
 if(!total)return toast('Tidak ada item untuk dipilih.',true);
 if(total>SKIP_MAX)throw Error(`Lebih dari ${n(SKIP_MAX)} item. Persempit pencarian.`);
 if(total>200&&!confirm(`Pilih semua ${n(total)} item hasil pencarian?`))return;
 let rows;try{rows=await fetchAllPages('skip_candidates',{p_store:c.store,p_search:c.skipSearch||''},x=>[x.item_key,x.item_name]);}catch(e){throw Error(`Gagal memuat semua hasil pencarian: ${e.message}`)}
 rows.forEach(([k,v])=>c.skipSelected.set(k,v));
 await showSkipWizard();toast(`${n(rows.length)} item hasil pencarian dipilih.`);
};
ACT['cov-skip-clear']=async()=>{state.cov.skipSelected.clear();await showSkipWizard()};
CHG['cov-skip-reason']=el=>{state.cov.skipReason=el.value};
ACT['cov-skip-submit']=async()=>{
 const c=state.cov;
 if(!canSkipStore())throw Error('Anda tidak memiliki akses Lewati Item.');
 if(state.me.role==='store'&&c.store!==state.me.store_code)throw Error('Akun Store hanya boleh memproses tokonya sendiri.');
 const items=[...(c.skipSelected?.keys()||[])];
 if(items.length<1)throw Error('Pilih item terlebih dahulu.');
 if(items.length>SKIP_MAX)throw Error(`Maksimal ${n(SKIP_MAX)} item per konfirmasi.`);
 const reasonCode=$('#covSkipReason')?.value||c.skipReason;
 const note=($('#covSkipNote')?.value??c.skipNote??'').trim();
 c.skipNote=note;c.skipReason=reasonCode;
 const preset=SKIP_REASONS.find(x=>x[0]===reasonCode);
 if(!preset)throw Error('Pilih alasan terlebih dahulu.');
 if(reasonCode==='LAINNYA'&&note.length<8)throw Error('Alasan lain wajib ditulis, minimal 8 karakter.');
 const reason=(reasonCode==='LAINNYA'?note:(preset[1]+(note?' — '+note:''))).slice(0,500);
 if(reason.length<8)throw Error('Alasan minimal 8 karakter.');
 if(!confirm(`Konfirmasi Lewati ${n(items.length)} item di ${labelStore(c.store)}?\n\n${items.slice(0,6).map(x=>'• '+(c.skipSelected.get(x)||x)).join('\n')}${items.length>6?`\n... dan ${n(items.length-6)} item lain`:''}\n\nAlasan: ${reason}${items.length>SKIP_BATCH?`\n\nDiproses otomatis dalam ${n(Math.ceil(items.length/SKIP_BATCH))} paket @${SKIP_BATCH} item.`:''}\n\nTindakan ini menyelesaikan cakupan tanpa mengubah stok fisik, hasil Counting, selisih, atau BA.`))return;
 let out;
 try{out=await skipInBatches(c.store,items,reason);}
 catch(e){
  // Hapus dari pilihan item yang sudah terkirim di paket sukses agar tidak dikirim ulang.
  if(e.partial)items.slice(0,e.partial.sent).forEach(k=>c.skipSelected.delete(k));
  c.skipOffset=0;await showSkipWizard();throw e;
 }
 c.skipSelected.clear();c.skipNote='';c.skipOffset=0;
 await showSkipWizard();toast(`${n(out.skipped)} item berhasil dilewati. Terhitung dalam cakupan, bukan hasil hitung fisik.`);
};
CHG['cov-store']=async el=>{const c=state.cov;c.semua=el.value==='*';if(c.semua)return showCoverage();c.store=el.value;c.offset=0;c.search='';gcovReset({cycle:''});if(c.tab!=='ITEM')c.tab='';covClearSelection();await showCoverage()};
ACT['cov-filter']=async el=>{const c=state.cov;c.filter=el.dataset.v;c.offset=0;covClearSelection();await showCoverage()};
ACT['cov-find']=async()=>{const c=state.cov;c.search=$('#covSearch').value.trim();c.offset=0;covClearSelection();await showCoverage()};
ACT['cov-clear']=async()=>{const c=state.cov;c.search='';c.filter='ALL';c.offset=0;covClearSelection();await showCoverage()};
ACT['cov-prev']=async()=>{const c=state.cov;c.offset=Math.max(0,c.offset-50);await showCoverage()};
ACT['cov-next']=async()=>{const c=state.cov;if(!c.data||c.offset+50>=c.data.total_filtered)return;c.offset+=50;await showCoverage()};
CHG['cov-more']=async el=>{const c=state.cov;c.filter=el.value||'ALL';c.offset=0;covClearSelection();await showCoverage()};
CHG['cov-pick-page']=el=>{const c=state.cov;if(c.selectMode==='FILTER')covClearSelection();for(const x of c.data?.items||[])el.checked?c.sel.add(x.sku):c.sel.delete(x.sku);covPaintBulk()};
ACT['cov-pick-all']=()=>{const c=state.cov;c.sel=new Set();c.selectMode='FILTER';covPaintBulk()};
ACT['cov-selection-clear']=()=>{covClearSelection();covPaintBulk()};
CHG['cov-pick']=el=>{const c=state.cov;
 // Melepas satu centang saat "semua hasil" aktif: kembali ke pilihan item pada halaman ini saja.
 if(c.selectMode==='FILTER'){c.selectMode='MANUAL';c.sel=new Set((c.data?.items||[]).map(x=>x.sku))}
 el.checked?c.sel.add(el.value):c.sel.delete(el.value);covPaintBulk()};
async function covOverride(items,action,useFilter=false){
 if(!isAdmin())throw Error('Hanya Master/Admin.');
 const c=state.cov;
 if(useFilter&&c.selectMode==='FILTER'){
  const count=Number(c.data?.total_filtered||0);
  if(!count)return toast('Tidak ada item pada hasil filter.',true);
  if(count>10000)throw Error('Maksimal 10.000 item per tindakan. Persempit filter.');
  let reason='';
  if(action==='UNLOCK'){
   reason=prompt(`Buka kunci item TERKUNCI dari hasil filter '${c.filter}' toko ${labelStore(c.store)} (${n(count)} item cocok, hanya yang perlu izin akan diproses). Isi alasan minimal 5 karakter:`)||'';
   if(!reason)return;if(reason.trim().length<5)throw Error('Alasan minimal 5 karakter.');
  }
  if(!confirm(`Konfirmasi ${action==='UNLOCK'?'BUKA KUNCI':'CABUT IZIN'} massal untuk toko ${labelStore(c.store)} berdasarkan filter '${c.filter}'? Maksimal ${n(count)} item diperiksa. Hasil SO lama tidak berubah.`))return;
  const out=await rpc('item_lock_override_filter',{p_store:c.store,p_filter:c.filter,p_search:c.search,p_action:action,p_reason:reason});
  covClearSelection();toast(`${n(out.changed)} item diperbarui sesuai filter.`);await showCoverage();return;
 }
 if(!items.length)return toast('Pilih item lebih dahulu.',true);
 if(items.length>SKIP_MAX)throw Error(`Maksimal ${n(SKIP_MAX)} item per tindakan.`);
 const label=items.length===1?items[0]:`${n(items.length)} item`;
 let reason='';
 if(action==='UNLOCK'){
  reason=prompt(`Alasan membuka kunci ${label} untuk satu SO tambahan (minimal 5 karakter):`)||'';
  if(!reason)return;
  if(reason.trim().length<5)throw Error('Alasan minimal 5 karakter.');
 }else if(!confirm(`Cabut izin membuka kunci untuk ${label}?`))return;
 let changed=0;
 try{changed=(await batchRpc('item_lock_override',items,chunk=>({p_store:c.store,p_items:chunk,p_action:action,p_reason:reason}),'changed',action==='UNLOCK'?'Buka Kunci':'Cabut Izin')).done;}
 catch(e){covClearSelection();await showCoverage();throw e;}
 const out={changed};
 covClearSelection();toast(action==='UNLOCK'?`${n(out.changed)} item dibuka untuk SO berikutnya.`:`${n(out.changed)} izin dicabut.`);
 await showCoverage();
}
ACT['cov-unlock']=el=>covOverride([el.dataset.sku],'UNLOCK');
ACT['cov-lock']=el=>covOverride([el.dataset.sku],'LOCK');
ACT['cov-unlock-selected']=()=>covOverride([...state.cov.sel||[]],'UNLOCK',true);
ACT['cov-lock-selected']=()=>covOverride([...state.cov.sel||[]],'LOCK',true);
// LEWATI untuk menyelesaikan cakupan, tanpa pernah mengubah angka stok/hasil fisik.
// v49: jumlah pilihan tidak dibatasi 50. Aplikasi mengirim otomatis per paket 50 item
// (batas aman per transaksi database), berurutan, dan berhenti jika ada paket yang gagal.
const SKIP_BATCH=20,SKIP_PAGE=50,SKIP_MAX=10000;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const isTimeout=e=>e&&(e.code==='57014'||/statement timeout|canceling statement/i.test(e.message||''));
// Panggilan baca: ulangi otomatis bila terkena statement timeout.
async function rpcRetry(name,args,tries=3){
 for(let a=1;;a++){try{return await rpc(name,args)}catch(e){if(!isTimeout(e)||a>=tries)throw e;await sleep(1500*a)}}
}
// v49b: kirim item per paket kecil, berurutan. Jika satu paket timeout, paket dipecah dua
// dan diulang (aman: transaksi yang timeout dibatalkan utuh oleh database). Broadcast sinkron
// ke perangkat lain dikirim sekali di akhir agar database tidak dibanjiri refresh.
async function batchRpc(name,items,argsFor,countKey,label,awal=SKIP_BATCH){
 const total=items.length;let size=Math.min(awal,total)||1,i=0,done=0,sent=0,tmo=0;
 state.syncMute=true;
 try{
  while(i<total){
   const chunk=items.slice(i,i+size);
   if(total>size)toast(`${label}: ${n(sent)}/${n(total)} item diproses…`);
   try{
    const out=await rpc(name,argsFor(chunk));
    done+=Number(out?.[countKey]||0);sent+=chunk.length;i+=chunk.length;tmo=0;
    if(i<total)await sleep(250);
   }catch(e){
    if(isTimeout(e)&&size>1){size=Math.max(1,Math.floor(size/2));await sleep(1500);continue;}
    if(isTimeout(e)&&tmo<2){tmo++;await sleep(3000*tmo);continue;}
    const ex=new Error(`${n(sent)} dari ${n(total)} item sudah berhasil diproses. Sisa ${n(total-sent)} item gagal: ${e.message}${isTimeout(e)?' — database sedang sibuk, coba lagi beberapa menit lagi (item yang sudah berhasil tidak perlu dipilih ulang).':''}`);
    ex.partial={done,sent};throw ex;
   }
  }
  return {done,sent};
 }finally{state.syncMute=false;if(sent)notifySync(name,items.length?syncStoreOf(argsFor([])):null);}
}
const skipInBatches=async(store,items,reason)=>{const r=await batchRpc('skip_items',items,chunk=>({p_store:store,p_items:chunk,p_reason:reason}),'skipped','Lewati');return {skipped:r.done,sent:r.sent}};
// Ambil seluruh hasil (semua halaman) dari RPC yang memakai p_offset/p_limit.
async function fetchAllPages(name,args,pick){
 const out=[];let offset=0,total=Infinity,guard=0;
 while(offset<total&&guard++<500){
  const d=await rpcRetry(name,{...args,p_offset:offset,p_limit:SKIP_PAGE});
  const rows=d?.items||[];total=Number(d?.total_filtered??0);
  if(!rows.length)break;rows.forEach(x=>out.push(pick(x)));offset+=rows.length;
  if(out.length>SKIP_MAX)throw Error(`Lebih dari ${n(SKIP_MAX)} item. Persempit filter/pencarian.`);
 }
 return out;
}

/* ---------- Pembersihan Database (Admin) ---------- */
const clnParams=()=>({p_audit_days:Math.max(1,Number($('#clnAudit')?.value)||365),p_upload_days:Math.max(1,Number($('#clnUpload')?.value)||30)});
const clnText=d=>`Rasio nol: ${n(d.zero_rounds)} · Audit lama: ${n(d.old_audit)} · Upload tak terpakai: ${n(d.stale_uploads)}`;
ACT['cln-scan']=async()=>{const d=await rpc('cleanup_scan',clnParams());$('#clnOut').textContent='Bisa dibersihkan — '+clnText(d)};
ACT['cln-run']=async()=>{
 if(!confirm('Bersihkan data sampah sekarang? SO, detail SO, dan inventory aktif tidak ikut terhapus.'))return;
 const d=await rpc('cleanup_run',clnParams());toast('Pembersihan selesai');
 $('#clnOut').textContent='Sudah dibersihkan — '+clnText(d);
};
ACT['cln-browser']=async()=>{
 const active=new Set((state.dashboard||[]).map(x=>x.cycle_id).filter(Boolean));
 // v60: satu toko bisa punya beberapa SO berjalan; draft semuanya dipertahankan.
 for(const c of await listSO({open:true}))if(countEditable(c))active.add(c.id);
 let removed=0;
 try{
  Object.keys(localStorage).filter(k=>k.startsWith('tsiSO_draft_')).forEach(k=>{
   const cid=k.slice('tsiSO_draft_'.length);if(!active.has(cid)){localStorage.removeItem(k);removed++}});
 }catch(e){}
 toast(`Draft browser dibersihkan: ${n(removed)} item`);
};

/* ---------- Audit rasio historis (Admin): resync hanya jika detail SO lengkap ---------- */
const covSyncText=d=>`${n(d.changed)} perbedaan dengan detail SO yang masih tersedia. ${d.unverifiable_cycles
 ?`Ada ${n(d.unverifiable_cycles)} SO historis tanpa detail lengkap; sinkronisasi DIBLOKIR agar rasio lama tidak terhapus. Gunakan Buka Kunci Master bila perlu SO tambahan.`
 :`Detail SO masih lengkap. ${d.changed?'Periksa perbedaan sebelum menerapkan.':'Tidak ada perubahan.'}`}
 ${(d.sample||[]).slice(0,8).map(x=>`${x.sku}: ${x.dari}x→${x.menjadi}x`).join(', ')}`;
ACT['cov-sync-check']=async()=>{const d=await rpc('rounds_resync',{p_store:state.cov.store,p_apply:false});$('#covSync').textContent=covSyncText(d)};
ACT['cov-sync-apply']=async()=>{
 const c=state.cov;const d=await rpc('rounds_resync',{p_store:c.store,p_apply:false});
 if(!d.changed||!d.can_apply){$('#covSync').textContent=covSyncText(d);return}
 if(!confirm('Terapkan sinkronisasi rasio?\n'+covSyncText(d)))return;
 await rpc('rounds_resync',{p_store:c.store,p_apply:true});toast('Rasio disinkronkan');await showCoverage();
};

/* ---------- Hapus permanen SO APPROVED yang salah (Admin, tanpa export) ---------- */
ACT['so-hard-del']=async el=>{
 const id=el.dataset.id,no=(state.exp?.rows||[]).find(r=>r.id===id)?.no||el.closest('.card')?.querySelector('b.mono')?.textContent||'';
 if(!confirm(`HAPUS PERMANEN ${no||'SO ini'} dari database dan aplikasi?\n\nSemua hitungan dan alasan di SO ini ikut terhapus dan tidak bisa dikembalikan. Unduh CSV-nya dulu bila masih diperlukan.\n\nDetail item dihapus, rasio item dikembalikan, dan SO tidak lagi dihitung di dashboard. Tidak perlu export. Lanjutkan?`))return;
 // v55: detail yang sudah dibersihkan dikembalikan dulu supaya rasio item ikut dikoreksi. Tanpa arsip ringkas: aturan lama.
 try{await rpc('archive_restore',{p_cycle:id})}catch(e){}
 const out=await rpc('hard_delete',{p_cycles:[id]});
 toast(out.archived_rounds_not_reverted
  ?'SO dihapus. Detail historis sudah dibersihkan; periksa Audit Rasio dan gunakan Buka Kunci Master jika perlu.'
  :'SO dihapus permanen');
 state.validation.open=false;state.validation.data=null;
 await refreshDashboard();await render();
};

/* ---------- Presence: siapa yang aktif, di menu mana, dan sedang mengerjakan apa ---------- */
let presCh=null,presKey=null,presTimer=null;
function presActivity(){
 const pg=state.page,f=document.activeElement;
 if(pg==='count'){
  if(f?.closest?.('#countTable')){
   const tr=f.closest('tr[data-sku]');const pos=POS.find(([k])=>k===f.dataset.pos);
   return `Mengisi ${pos?pos[1]:'alasan'} · Item ${tr?.querySelector('.nm')?.textContent?.trim()||''}`;
  }
  return (state.count.open||state.me.role==='store')?'Counting SO':'Daftar SO counting';
 }
 if(pg==='validation')return state.validation.open?'Validasi SPV (detail SO)':'Daftar validasi SPV';
 if(pg==='schedule')return state.builder?'Membuat / mengubah jadwal SO':'Melihat jadwal SO';
 if(pg==='ba')return state.ba?.open?'Berita Acara (detail)':'Daftar Berita Acara';
 if(pg==='coverage')return 'Cakupan Item';
 if(pg==='repeat')return 'Selisih Berulang';
 if(pg==='upload')return 'Upload inventory';
 if(pg==='export')return 'Export & pembersihan';
 if(pg==='admin')return 'Manajemen akses';
 return 'Dashboard';
}
function presPayload(){
 const f=document.activeElement;const inTbl=f?.closest?.('#countTable, #valTable');
 const tr=inTbl?f.closest('tr[data-sku]'):null;
 return {key:presKey,name:state.me.name||state.me.email,role:state.me.role,store:state.store||'',storeLabel:presStoreLabel(),
  pid:state.page,so:presCycleId(),sku:tr?tr.dataset.sku:null,
  page:(PAGE[state.page]||PAGE.dashboard)[0],act:presActivity(),at:Date.now()};
}
function presStoreLabel(){
 if(state.me?.role==='store'||['count','validation'].includes(state.page))return labelStore(state.store)||'';
 if(state.page==='dashboard'&&state.dash.store)return labelStore(state.dash.store)||'';
 return 'Semua toko';
}
function presCycleId(){
 if(state.page==='count')return state.count.data?.cycle_id||null;
 if(state.page==='validation')return state.validation.data?.cycle_id||null;
 return null;
}
// v56: Supabase membatasi 5 pembaruan status per 30 detik per perangkat; lebih dari itu channel ditutup
// dan daftar "user aktif" salah. Pindah halaman/SO dikirim paling cepat tiap 8 detik, pindah baris item
// tiap 25 detik, dan status yang tidak berubah tidak dikirim. Yang terkirim selalu keadaan terakhir.
const PRES_GAP=8000,PRES_ROW_GAP=25000;
let presSentAt=0,presSentMain='',presSentSku='',presJoined=false,presRetry=null;
function sendPresence(){
 if(!presCh||!state.me||!presJoined)return;
 const p=presPayload(),{sku,at,...main}=p;
 presSentAt=Date.now();presSentMain=JSON.stringify(main);presSentSku=sku||'';
 presCh.track(p).catch(()=>{});
}
function updatePresence(){
 if(!presCh||!state.me)return;
 clearTimeout(presTimer);
 presTimer=setTimeout(()=>{
  if(!presCh||!state.me||!presJoined)return;
  const {sku,at,...main}=presPayload();
  const mainSame=JSON.stringify(main)===presSentMain;
  if(mainSame&&(sku||'')===presSentSku)return;
  const wait=presSentAt+(mainSame?PRES_ROW_GAP:PRES_GAP)-Date.now();
  if(wait<=0)sendPresence();else presTimer=setTimeout(sendPresence,wait);
 },120);
}
function renderPresence(){
 if(!presCh||!state.me)return;
 const st=presCh.presenceState?presCh.presenceState():{};
 let list=Object.values(st).flat();
 if(state.me.role==='store')list=list.filter(x=>x.store===state.me.store_code);
 list.sort((a,b)=>(a.name||'').localeCompare(b.name||''));
 const cnt=$('#presN');if(cnt)cnt.textContent=n(list.length);
 presOthers=list.filter(x=>x.key!==presKey);
 paintNavPresence();
 paintRowBusy();
 const panel=$('#presPanel');
 if(panel&&!panel.classList.contains('hidden')){
  panel.innerHTML=`<div class="pres-head"><b>User aktif</b><span class="small muted">${n(list.length)} sesi</span></div>`+
   (list.map(x=>{const mins=Math.max(0,Math.round((Date.now()-(x.at||Date.now()))/60000));
    return `<div class="pres-row"><div class="pres-av">${escapeHTML(ini(x.name))}</div><div class="pres-main">
      <div class="pres-name">${escapeHTML(x.name||'-')} ${chip(String(x.role||'').toUpperCase(),String(x.role||'').toUpperCase())}</div>
      <div class="small"><b>${escapeHTML(x.page||'-')}</b>${x.storeLabel?` · ${escapeHTML(x.storeLabel)}`:''}</div>
      <div class="small muted">${escapeHTML(x.act||'')}</div>
      <div class="small muted">${mins<1?'baru saja':mins+' menit lalu'}</div></div></div>`}).join('')||'<div class="empty small">Tidak ada user lain yang aktif.</div>');
 }
}
let syncCh=null,syncTimer=null;
function startSync(){
 if(syncCh)return;
 try{syncCh=sb.channel('so-sync',{config:{broadcast:{self:false}}}).on('broadcast',{event:'changed'},({payload})=>onRemoteChanged(payload)).subscribe()}
 catch(e){syncCh=null}
}
function stopSync(){if(syncCh){try{sb.removeChannel(syncCh)}catch(e){}syncCh=null}clearTimeout(syncTimer);syncTimer=null}
function notifySync(kind,store){
 if(!syncCh)return;
 try{const r=syncCh.send({type:'broadcast',event:'changed',payload:{kind,store,at:Date.now()}});if(r&&r.catch)r.catch(()=>{})}catch(e){}
}
// v56: kode toko dari sebuah aksi. Bila hanya ada nomor SO, dicari dari daftar yang sudah dimuat;
// null = tidak diketahui / lebih dari satu toko, sehingga semua perangkat tetap memuat ulang.
function syncStoreOf(args){
 if(args.p_store)return args.p_store;
 const ids=Array.isArray(args.p_cycles)?args.p_cycles:args.p_cycle?[args.p_cycle]:[];
 if(!ids.length)return null;
 const known=[...(state.sch.rows||[]),...(state.count.rows||[]),...(state.count.cycles||[]),...(state.validation.rows||[]),...(state.exp.rows||[])];
 const codes=new Set(ids.map(id=>known.find(x=>x.id===id)?.store_code||null));
 return codes.size===1?[...codes][0]:null;
}
// v56: akun Store mengabaikan perubahan toko lain, dan setiap perangkat memuat ulang pada waktu acak
// supaya database tidak menerima permintaan semua perangkat pada saat yang sama. Aksi beruntun digabung.
/* v94: perubahan kecil dari perangkat lain tidak lagi membuat semua perangkat memuat ulang semuanya.
   - Koreksi per baris di Validasi dan tanda tangan BA hanya menyegarkan menu yang menampilkannya.
   - Tab yang tidak sedang dilihat menunggu sampai dibuka lagi.
   - Perubahan toko lain disegarkan paling sering tiap 20 detik; toko sendiri tetap cepat. */
const SYNC_BARIS=new Set(['validate_edit','validate_line','reason_all','ba_reason_set']);
let syncAt=0,syncTunda=false;
function onRemoteChanged(p){
 const mine=state.me?.role==='store'?state.me.store_code:'';
 if(mine&&p?.store&&p.store!==mine)return;
 const kind=String(p?.kind||''),ba=kind.startsWith('ba_')&&!/^ba_(create|revalidate)/.test(kind);
 if(SYNC_BARIS.has(kind)||ba){
  const pg=ba?'ba':'validation';if(state.page!==pg){snaps.delete(pg);return}
 }else invalidateReportCache();
 if(syncTimer||syncTunda)return;
 const dekat=!!mine&&p?.store===mine,beda=!!(p?.store&&state.store&&p.store!==state.store);
 const sela=dekat?Math.max(0,syncAt+4000-Date.now()):Math.max(0,syncAt+(beda||state.page==='dashboard'||SYNC_BARIS.has(kind)?20000:8000)-Date.now());
 syncTimer=setTimeout(()=>{syncTimer=null;if(document.visibilityState==='hidden'){syncTunda=true;return}refreshFromRemote()},400+sela+Math.random()*(dekat?1100:5600));
}
document.addEventListener('visibilitychange',()=>{if(syncTunda&&document.visibilityState==='visible'&&state.me){syncTunda=false;refreshFromRemote()}});
async function refreshFromRemote(){
 if(serverSibuk()){syncTimer=setTimeout(()=>{syncTimer=null;refreshFromRemote()},sibukSampai-Date.now()+2000+Math.random()*8000);return}
 syncAt=Date.now();
 const a=document.activeElement;
 const typing=!!(a&&a.closest&&a.closest('#content')&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName));
 if(typing||upRows.length||state.ba?.gab)return;
 await silently(quietRender);
}
function joinPresence(){
 presRetry=null;
 if(presCh||!state.me)return;
 try{
  const ch=sb.channel('so-presence',{config:{presence:{key:presKey}}});
  presCh=ch;presJoined=false;
  ch.on('presence',{event:'sync'},()=>renderPresence())
   .subscribe(status=>{
    if(presCh!==ch)return;
    if(status==='SUBSCRIBED'){presJoined=true;sendPresence()}
    else if(status==='CLOSED'){
     // Ditutup server: masuk lagi setelah jendela batas 30 detik lewat.
     presCh=null;presJoined=false;clearTimeout(presRetry);presRetry=setTimeout(joinPresence,31000+Math.random()*5000);
    }else presJoined=false;
   });
 }catch(e){presCh=null}
}
function startPresence(){
 if(presCh||presRetry||!state.me)return;
 presKey=`${state.me.id}-${Math.random().toString(36).slice(2,8)}`;
 joinPresence();
 document.addEventListener('focusin',updatePresence);
 document.addEventListener('focusout',updatePresence);
}
function stopPresence(){
 clearTimeout(presRetry);presRetry=null;
 const ch=presCh;presCh=null;presJoined=false;
 if(ch){try{sb.removeChannel(ch)}catch(e){}}
 clearTimeout(presTimer);
}
/* ---------- v87: tabel di HP ----------
   Di layar sempit setiap baris tabel menjadi kartu, sehingga status dan tombol di kolom kanan langsung terlihat.
   Judul kolom disalin ke tiap sel; tampilannya diatur di style.css. Di komputer tidak ada yang dijalankan. */
const hpMQ=matchMedia('(max-width:760px)');let hpJob=0;
function hpTables(){
 hpJob=0;const c=$('#content');if(!c||!hpMQ.matches)return;
 for(const t of c.querySelectorAll('.tablewrap>table:not(#countTable)')){
  if(t.closest('#baPrint')||!t.tHead)continue;
  const ths=[...t.tHead.rows[t.tHead.rows.length-1].cells],h=ths.map(x=>x.querySelector('input')?'':x.textContent.trim());
  if(!t.classList.contains('hp-kartu')){t.classList.add('hp-kartu');if(ths.some(x=>x.querySelector('input')))t.classList.add('hp-pilih')}
  for(const b of t.tBodies)for(const r of b.rows){
   if(r.dataset.hp)continue;r.dataset.hp=1;let k=0,judul=false;
   for(const d of r.cells){
    const l=h[k]||'';k+=d.colSpan;
    if(d.colSpan>1){d.classList.add('hp-penuh');continue}
    if(d.querySelector(':scope>input[type=checkbox],:scope>label>input[type=checkbox]:only-child')&&!d.textContent.trim()){d.classList.add('hp-cek');continue}
    if(!judul){judul=true;d.classList.add('hp-judul');continue}
    if(l)d.dataset.l=l;
    if(d.querySelector('button,textarea,select,a.btn'))d.classList.add('hp-penuh');
    else if(!d.textContent.trim()&&!d.children.length)d.classList.add('hp-kosong');
   }
  }
 }
}
const hpNanti=()=>{if(!hpJob&&hpMQ.matches)hpJob=requestAnimationFrame(hpTables)};
new MutationObserver(hpNanti).observe($('#root'),{childList:true,subtree:true});
hpMQ.addEventListener?.('change',hpNanti);
ACT['presence-toggle']=async()=>{const p=$('#presPanel');if(!p)return;p.classList.toggle('hidden');renderPresence()};
document.addEventListener('click',e=>{const p=$('#presPanel');if(p&&!p.classList.contains('hidden')&&!e.target.closest('.presence-wrap'))p.classList.add('hidden')});

let presOthers=[];
// Avatar user lain di menu yang sedang mereka buka
function paintNavPresence(){
 $$('#nav [data-page]').forEach(b=>{
  const who=presOthers.filter(x=>x.pid===b.dataset.page);
  let box=b.querySelector('.pres-stack');
  if(!box){box=document.createElement('span');box.className='pres-stack';b.appendChild(box)}
  box.innerHTML=who.slice(0,3).map(x=>`<i class="pres-dot" title="${escapeHTML(x.name)} · ${escapeHTML(x.act||'')}">${escapeHTML(ini(x.name))}</i>`).join('')+(who.length>3?`<i class="pres-dot more">+${who.length-3}</i>`:'');
 });
}
// Tanda di baris yang sedang diisi user lain (pengingat agar tidak mengisi baris yang sama)
function paintRowBusy(){
 const cid=presCycleId();
 $$('#content tr.row-busy').forEach(tr=>{tr.classList.remove('row-busy');tr.querySelectorAll('.busy-tag').forEach(e=>e.remove())});
 if(!cid||!presOthers.some(x=>x.sku&&x.so===cid))return;
 presOthers.filter(x=>x.sku&&x.so===cid).forEach(x=>{
  $$('#countTable tr[data-sku], #valTable tr[data-sku]').filter(r=>r.dataset.sku===x.sku).forEach(tr=>{
   tr.classList.add('row-busy');
   const cell=tr.querySelector('td.nm')||tr.firstElementChild;
   if(cell)cell.insertAdjacentHTML('beforeend',`<span class="busy-tag">✎ ${escapeHTML(x.name)} sedang mengisi</span>`);
  });
 });
}

// ===== Berita Acara (BA): approval berjenjang SPV lalu Manager, checklist adjust per BA =====
const BA_MATCH={ALL:()=>true,REVALIDATION:x=>!!x.revalidating_at,WAIT_SPV:x=>!x.spv_at&&!x.revalidating_at,WAIT_MGR:x=>!!x.spv_at&&!x.mgr_at&&!x.revalidating_at,WAIT_ADJ:x=>!!x.mgr_at&&!x.adj_at,ADJUSTED:x=>!!x.adj_at,NOT_EXPORTED:x=>!x.exported_at};
const BA_LABEL=[['ALL','Semua'],['REVALIDATION','Revalidasi'],['WAIT_SPV','Menunggu SPV'],['WAIT_MGR','Menunggu Manager'],['WAIT_ADJ','Belum di-adjust'],['ADJUSTED','Sudah di-adjust'],['NOT_EXPORTED','Belum diekspor']];
const baState=()=>state.ba||(state.ba={status:'ALL',store:'ALL',open:null,all:[]});
const baFiltered=b=>(b.all||[]).filter(x=>(BA_MATCH[b.status]||BA_MATCH.ALL)(x)&&(b.store==='ALL'||x.store_code===b.store)&&(!b.hasMeta||soTypeOf(x)===typeTabs().ba));
// v101: Master (Admin) boleh menyetujui semua BA, termasuk yang ia tanda tangani sendiri sebagai SPV; approver Grand yang ditugaskan tetap bisa menyetujui BA-nya.
const baCanMgr=x=>state.me.role==='admin'||(!!x.approver&&x.approver===state.me.id);
async function baMgrSign(ids){
 if(state.me.role==='admin'){
  try{return await rpc('ba_master_sign',{p_bas:ids})}
  catch(ex){
   if(!rpcMissing(ex,'ba_master_sign'))throw ex;state.online=true;
   const lain=(baState().all||[]).filter(x=>ids.includes(x.id)&&x.approver&&x.approver!==state.me.id);
   if(lain.length)throw Error(`${n(lain.length)} BA ditugaskan ke approver lain (${[...new Set(lain.map(x=>x.approver_name||'approver'))].join(', ')}). Jalankan SQL 101 di Supabase agar Master bisa menyetujuinya.`);
  }
 }
 return baState().hasMeta?rpc('ba_mgr_sign',{p_bas:ids}):rpc('ba_sign_bulk',{p_bas:ids,p_level:'MGR'});
}
// Alasan tombol Setujui Manager belum ada, supaya tidak perlu ditebak.
function baMgrKet(x,h){
 if(h.mgr_at||h.adj_at||state.me.role!=='admin')return '';
 if(!h.spv_at)return 'BA ini belum bisa disetujui Manager karena SPV belum tanda tangan. SPV toko atau Anda sebagai Master bisa menekan Tanda tangan SPV, lalu Setujui Manager.';
 return '';
}
const fmtDT=t=>t?new Date(t).toLocaleString('id-ID',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Makassar'})+' WITA':'—';
// v87: setiap BA yang belum disetujui Manager punya tombol Revalidasi. v92: BA yang sudah disetujui, di-adjust, atau diexport tidak menampilkan apa pun.
const RV_KET={EXPORT:'CSV SO sudah diexport',ARSIP:'Detail SO sudah dibersihkan'};
function rvState(x){
 if(x.g53hidden||x.revalidating_at)return null;
 if(x.adj_at)return {ket:'Sudah di-adjust'};
 if(x.mgr_at)return {ket:'Sudah disetujui Manager'};
 if(x.exported_at)return {ket:'BA sudah diexport'};
 if(x.so_status!=='APPROVED')return null;
 return {ok:true,kunci:[x.cycle_archived_at&&'ARSIP',x.cycle_exported_at&&'EXPORT'].filter(Boolean)};
}
function rvHTML(x,big){
 const s=rvState(x);if(!s)return '';
 if(!s.ok)return '';
 return btn(big?'Revalidasi SO':'Revalidasi','ba-revalidate',big?'danger':'outline sm',{id:x.id,kunci:s.kunci.join(' ')})+(s.kunci.length?`<small class="muted rv-ket">${s.kunci.map(k=>RV_KET[k]).join(', ')}</small>`:'');
}
async function showBA(){
 const live=viewTicket();
 const b=baState();
 if(b.open)return loadBADetail();
 if(b.gab)return loadBAGabung();
 // v94: centang, saring, dan pilih toko memakai daftar yang sudah ada di layar (paling lama 1 menit).
 const segar=!!(b.lokal&&b.all&&Date.now()-b.at<60000),jenis=typeTabs().ba;b.lokal=false;
 const [all,meta]=segar?[b.all,null]:await Promise.all([rpc('ba_list',{p_store:null,p_status:'ALL',p_limit:500}),g53Rpc('ba_meta',{}).catch(()=>null)]);
 if(meta){
  const m=new Map(meta.map(x=>[x.id,x]));
  for(const x of all){const e=m.get(x.id);if(e){x.so_type=e.so_type;x.approver=e.approver;x.approver_name=e.approver_name}}
  // BA Grand yang ditugaskan ke saya tetapi bukan toko saya
  for(const e of meta)if(e.row&&!all.some(x=>x.id===e.id))all.push({...e.row,so_type:e.so_type,approver:e.approver,approver_name:e.approver_name,g53hidden:true});
  all.sort((a,c)=>String(c.created_at).localeCompare(String(a.created_at)));
 }
 if(!segar){b.hasMeta=!!meta;b.at=Date.now()}
 b.all=all;b.sel=b.sel||new Set();
 const rows=baFiltered(b),tampil=new Set(rows.map(x=>x.id));
 // v102: hanya BA yang tampil yang boleh terpilih. Centang dari toko atau status sebelumnya dilepas agar tidak ikut diproses.
 for(const id of [...b.sel])if(!tampil.has(id))b.sel.delete(id);
 const picked=all.filter(x=>b.sel.has(x.id));
 const useSel=picked.length>0;
 // Aksi hanya berlaku untuk BA yang dicentang. Tanpa pilihan, semua tombol aksi nonaktif.
 const scope=picked;
 const role=state.me.role;
 const canSpv=role==='spv'||role==='admin',canMgr=role==='admin'||all.some(x=>x.approver===state.me.id);
 const cSpv=scope.filter(x=>!x.spv_at&&!x.revalidating_at&&x.so_status==='APPROVED'&&!x.g53hidden).length;
 const cMgr=scope.filter(x=>x.spv_at&&!x.mgr_at&&!x.revalidating_at&&x.so_status==='APPROVED'&&(state.me.role==='admin'||x.spv_by!==state.me.id)&&baCanMgr(x)).length;
 const cnt={html:scope.filter(x=>!x.revalidating_at&&x.so_status==='APPROVED').length,csv:scope.filter(x=>x.mgr_at).length,mark:scope.filter(x=>x.mgr_at&&!x.adj_at).length,clean:picked.filter(x=>x.exported_at).length,unmark:picked.filter(x=>x.adj_at).length};
 const stores=[...new Map(all.map(x=>[x.store_code,x.store_name])).entries()];
 const tabRows=(b.all||[]).filter(x=>(BA_MATCH[b.status]||BA_MATCH.ALL)(x)&&(b.store==='ALL'||x.store_code===b.store));
 const allOn=rows.length>0&&rows.every(x=>b.sel.has(x.id));
 const act=(lbl,k,c,kind)=>c?`<button class="btn sm ${kind}" data-act="ba-run" data-do="${k}">${lbl}${c<picked.length?` (${n(c)})`:''}</button>`:'';
 live();$('#content').innerHTML=`<div class="card">
  <div class="card-head"><div><h3>Berita Acara SO</h3><p class="muted small">SPV tanda tangan dulu, lalu Manager menyetujui. Setelah itu export CSV untuk Moka dan tandai adjust.</p></div><span class="chip blue"><i></i>${n(all.length)} BA aktif</span></div>
  ${b.hasMeta?typeTabsHTML('ba',tabRows):''}
  <div class="ba-saring no-print"><div class="ba-tabs">${BA_LABEL.map(([k,l])=>`<button class="tab ${b.status===k?'on':''}" data-act="ba-filter" data-k="${k}">${l} <b>${n(all.filter(x=>BA_MATCH[k](x)&&(b.store==='ALL'||x.store_code===b.store)&&(!b.hasMeta||soTypeOf(x)===typeTabs().ba)).length)}</b></button>`).join('')}</div>
  <div class="ba-bulk"><select class="input" data-change="ba-store" aria-label="Toko"><option value="ALL">Semua toko</option>${stores.map(([c,nm])=>`<option value="${escapeHTML(c)}" ${b.store===c?'selected':''}>${escapeHTML(nm||c)}</option>`).join('')}</select>${rstHTML('ba')}</div></div>
  ${useSel?`<div class="ba-bar no-print">
   <div class="ba-scope"><b>${n(picked.length)} BA dipilih</b><button class="btn ghost sm" data-act="ba-clear-sel">Kosongkan</button></div>
   <div class="ba-acts">
    ${cnt.html>1?act('Lihat gabungan','lihat',cnt.html,'primary'):''}
    ${canSpv?act('Tanda tangan SPV','sign-spv',cSpv,'primary'):''}
    ${canMgr?act('Setujui Manager','sign-mgr',cMgr,'primary'):''}
    ${act('Tandai adjust','mark',cnt.mark,'primary')}
    ${act('Unduh HTML','html',cnt.html,'outline')}
    ${act('Unduh CSV','isi',cnt.html,'outline')}
    ${act('Export CSV adjust','csv',cnt.csv,'outline')}
    ${act('Batalkan tanda adjust','unmark',cnt.unmark,'ghost')}
    ${act('Bersihkan dari database','clean',cnt.clean,'danger')}
   </div>
  </div>`:rows.length?'<div class="ba-bar kosong no-print">Centang beberapa BA satu toko untuk melihat atau mengunduh gabungannya. Tanda tangan dan tandai adjust juga bisa sekaligus.</div>':''}
  <div id="baTrace" class="no-print"></div>
  ${monthFolders('ba',rows,x=>mfKeyTs(x.created_at),g=>baTableHTML(g,b,allOn),g=>`${n(g.length)} BA`)||'<div class="empty">Tidak ada BA pada filter ini.</div>'}
 </div>`;
 if(role!=='store'&&!(segar&&b.jejak===jenis&&b.jejakAda))b.jejak=typeTabs().ba,b.jejakAda=true,silently(()=>paintTrace('#baTrace','BA',b.hasMeta?typeTabs().ba:'GRAND')).catch(()=>{});
}
async function baLukis(){
 const b=baState(),y=scrollY,lama=$('#baTrace'),jenis=b.jejak;b.lokal=true;b.jejakAda=!!lama;await showBA();
 const baru=$('#baTrace');if(lama&&baru&&lama!==baru&&jenis===typeTabs().ba)baru.replaceWith(lama);scrollTo(0,y);
}
// Tabel BA untuk satu folder bulan.
function baTableHTML(g,b,allOn){return `<div class="tablewrap"><table class="ba-tbl"><thead><tr><th><input type="checkbox" data-change="ba-pick-all" ${allOn?'checked':''}/></th><th>No BA</th><th>Toko dan waktu</th><th>SPV</th><th>Manager</th><th>Adjust</th><th>Export</th><th>Aksi</th></tr></thead><tbody>
  ${g.map(x=>`<tr>
   <td><input type="checkbox" data-change="ba-pick" data-id="${escapeHTML(x.id)}" ${b.sel.has(x.id)?'checked':''}/></td>
   <td><b class="mono">${escapeHTML(x.ba_no)}</b></td>
   <td class="ba-toko">${escapeHTML(x.store_name)}<small class="muted">${fmtDT(x.created_at)}</small></td>
   <td>${x.revalidating_at?chip('RECOUNT','Revalidasi'):x.spv_at?`<span class="chip green"><i></i>${escapeHTML(x.spv_name)}</span>`:'<span class="chip gray"><i></i>Menunggu</span>'}</td>
   <td>${x.mgr_at?`<span class="chip green"><i></i>${escapeHTML(x.mgr_name)}</span>`:'<span class="chip gray"><i></i>Menunggu</span>'}${!x.mgr_at&&x.approver_name?`<br><small class="muted" title="Approver Manager Grand SO">${x.approver===state.me.id?'<b>Approver: Anda</b>':'Approver: '+escapeHTML(x.approver_name)}</small>`:''}</td>
   <td><label class="ba-adj"><input type="checkbox" data-change="ba-adj" data-id="${escapeHTML(x.id)}" ${x.adj_at?'checked':''} ${x.mgr_at&&!x.g53hidden?'':'disabled'}/> ${x.adj_at?`<span>Sudah${x.adj_name?`<small class="muted">${escapeHTML(x.adj_name)}</small>`:''}</span>`:(x.mgr_at?'Tandai':'<span class="muted" title="Bisa ditandai setelah Manager menyetujui">Belum</span>')}</label></td>
   <td>${x.revalidating_at?chip('RECOUNT','Ditahan'):x.exported_at?chip('TALLY','Sudah'):chip('SUBMITTED','Belum')}</td>
   <td><div class="row">${btn('Detail','ba-open','ghost sm',{id:x.id})}${rvHTML(x)}</div></td></tr>`).join('')}
  </tbody></table></div>`;
}
// v52: BA Grand SO memuat seluruh item yang dihitung (sesuai + selisih). Partial tetap hanya item selisih.
let baAllAvailable=true,baReasonAnyAvailable=true;
async function baAllLines(ids){
 if(!baAllAvailable||!ids.length)return new Map();
 try{const r=await rpc('ba_all_lines',{p_bas:ids});return new Map((r||[]).map(x=>[x.id,x.lines||[]]))}
 catch(ex){if(rpcMissing(ex,'ba_all_lines')){baAllAvailable=false;return new Map()}throw ex}
}
// v77: akurasi di BA dihitung dari ringkasan yang tersimpan saat BA dibuat, jadi sama dengan isi BA walau SO dibersihkan.
function baAcc(s){
 const t=Number(s.tally_count)||0,all=t+(Number(s.variance_count)||0),ada=s.sys_qty!=null&&s.abs_qty!=null,a=accuracyOf({appr_total:all,appr_tally:t,appr_sys_qty:Number(s.sys_qty)||0,appr_abs_qty:Number(s.abs_qty)||0});
 const net=Number(s.net_qty)||0,abs=Number(s.abs_qty)||0;
 return{sku:PA(a.sku),qty:ada?PA(a.qty):'—',sys:ada?`${n(s.sys_qty)} pcs`:'—',abs:ada?`${n(abs)} pcs`:'—',rinci:ada&&abs?` <small>(kurang ${n((abs-net)/2)}, lebih ${n((abs+net)/2)})</small>`:''};
}
// Jenis SO untuk judul BA: dari daftar BA, atau dari isinya bila daftarnya belum memuat jenis.
const baJenis=(h,grand)=>((baState().all||[]).find(x=>x.id===h.id)?.so_type||(grand?'GRAND':'PARTIAL'))==='GRAND'?'GRAND':'PARTIAL';
// v099: nilai rupiah BA hanya ada di layar akun Master (diisi hppBA dari HPP). Cetakan, HTML, dan CSV BA tidak memuat rupiah.
const baRp=k=>`<span class="ba-rp" data-k="${k}">—</span>`;
const baNilai=full=>full||!isAdmin()||!state.hpp?'':`<tr class="no-print"><td>Nilai kekurangan</td><td class="num">${baRp('missing_value')}</td><td>Nilai kelebihan</td><td class="num">${baRp('surplus_value')}</td></tr>`;
function baArticle(h,s,lines,total,full,editReasons=false,grand=false,logo='logo.png'){
 const ac=baAcc(s);
 const stamp=(at,name,empty)=>at?`<b>${escapeHTML(name||'')}</b><small>Ditandatangani secara elektronik · ${fmtDT(at)}</small>`:`<i class="muted">${empty}</i>`;
 return `<article class="ba-doc" ${full?`data-ba="${escapeHTML(JSON.stringify([baKolom(h,grand)]))}"`:'id="baPrint"'}>
  <header class="ba-head">${logo?`<img src="${logo}" alt=""/>`:''}<div><h2>BERITA ACARA STOCK OPNAME - ${baJenis(h,grand)}</h2><p class="mono">${escapeHTML(h.ba_no)}</p></div></header>
  <table class="ba-meta"><tr><td>Toko</td><td>${escapeHTML(h.store_name)} (${escapeHTML(h.store_code)})</td><td>Tanggal SO</td><td>${fmtDT(h.started_at)}</td></tr>
  <tr><td>Dibuat oleh</td><td>${escapeHTML(h.created_name||'')}</td><td>Tanggal BA</td><td>${fmtDT(h.created_at)}</td></tr></table>
  <p class="ba-text">Telah dilakukan stock opname pada toko tersebut, dengan hasil sebagai berikut:</p>
  <table class="ba-sum"><tbody>
   <tr><td>Total Item dihitung</td><td class="num">${n(s.total_skus)}</td><td>Item sesuai sistem</td><td class="num">${n(s.tally_count)}</td></tr>
   <tr><td>Item selisih</td><td class="num">${n(s.variance_count)}</td><td><b>Akurasi by SKU</b></td><td class="num">${ac.sku}</td></tr>
   <tr><td>Stok sistem</td><td class="num">${ac.sys}</td><td>Selisih qty${ac.rinci}</td><td class="num">${ac.abs}</td></tr>
   <tr><td>Net selisih qty</td><td class="num">${signed(s.net_qty)}</td><td><b>Akurasi by QTY</b></td><td class="num">${ac.qty}</td></tr>
   ${baNilai(full)}
  </tbody></table>
  ${total?`<p class="ba-text">${grand?`Daftar seluruh item yang dihitung pada Grand SO (${n(lines.length)} item: ${n(s.variance_count)} selisih, ${n(s.tally_count)} sesuai sistem; item selisih di urutan atas). Daftar ini menjadi acuan stok secara keseluruhan`:'Daftar item selisih'}${!full&&lines.length<total?` (menampilkan ${n(lines.length)} dari ${n(total)} item, urut selisih terbesar; unduh untuk daftar lengkap)`:''}:</p>
  <div class="tablewrap ba-lines"><table><colgroup><col style="width:34%"/><col style="width:9%"/><col style="width:9%"/><col style="width:7%"/><col style="width:41%"/></colgroup><thead><tr><th>Nama item</th><th class="num">System</th><th class="num">Actual</th><th class="num">Selisih</th><th>Alasan</th></tr></thead><tbody>
  ${lines.map(l=>`<tr class="${grand&&Number(l.diff_qty)===0?'ba-tally':''}"${full&&l.pic?` data-p="${escapeHTML(l.pic)}"`:''}><td class="ba-item-name">${escapeHTML(l.item_name)}</td><td class="num">${n(l.system_qty)}</td><td class="num">${n(l.actual_qty)}</td><td class="num">${Number(l.diff_qty)===0&&grand?'0':signed(l.diff_qty)}</td><td class="ba-reason-cell">${editReasons?`<textarea class="input ba-reason-editor no-print" data-change="ba-reason" data-sku="${escapeHTML(l.sku)}" data-saved="${escapeHTML(l.reason||'')}" maxlength="500" rows="${grand&&Number(l.diff_qty)===0?1:2}" placeholder="${grand&&Number(l.diff_qty)===0?'Keterangan (opsional)':'Alasan wajib diisi'}">${escapeHTML(l.reason||'')}</textarea><span class="ba-reason-print">${escapeHTML(l.reason||'')}</span>`:`<span class="ba-reason-static">${escapeHTML(l.reason||'—')}</span>`}</td></tr>`).join('')}
  </tbody></table></div>`:'<p class="ba-text">Tidak ada selisih. Seluruh item sesuai dengan sistem.</p>'}
  <div class="ba-sign">
   <div><span>SPV Toko</span><div class="ba-stamp">${stamp(h.spv_at,h.spv_name,'Belum ditandatangani')}</div></div>
   <div><span>Manager</span><div class="ba-stamp">${stamp(h.mgr_at,h.mgr_name,'Belum disetujui')}</div></div>
  </div>
  ${h.adj_at?`<p class="ba-adjnote">Sudah di-adjust di sistem oleh ${escapeHTML(h.adj_name||'')} · ${fmtDT(h.adj_at)}</p>`:''}
 </article>`;
}
async function loadBADetail(){
 const live=viewTicket();
 const b=baState();
 const row=(b.all||[]).find(x=>x.id===b.open);
 // v53: BA Grand dibuka lewat ba_get_grand (seluruh item + approver; bisa dibuka approver yang ditugaskan)
 const gd=b.hasMeta&&row?.so_type==='GRAND'?await g53Rpc('ba_get_grand',{p_ba:b.open}):null;
 const [d,review]=await Promise.all([
  gd?Promise.resolve(gd):rpc('ba_get',{p_ba:b.open}),
  rpc('ba_revalidation_history',{p_ba:b.open}).catch(ex=>{if(row?.g53hidden||rpcMissing(ex,'ba_revalidation_history'))return {revalidating:false,history:[]};throw ex})
 ]);
 const all=gd?gd.lines:(await baAllLines([b.open])).get(b.open);
 const grand=!!all;
 const hiddenRow=!!row?.g53hidden;
 const h=d.header,s=d.summary||{},lines=grand?all:(d.lines||[]),total=grand?all.length:(s.variance_count||0),role=state.me.role;
 const pending=!!review.revalidating;
 const active=h.so_status==='APPROVED'&&!pending;
 const canSpv=active&&!h.spv_at&&(role==='spv'||role==='admin')&&!hiddenRow;
 const canEditReason=canSpv&&!h.exported_at;
 const canMgr=active&&!h.mgr_at&&!!h.spv_at&&(role==='admin'||row?.spv_by!==state.me.id)&&baCanMgr(h),mgrKet=active?baMgrKet(row,h):'';
 const rvBtn=role==='spv'||role==='admin'?rvHTML({...h,id:h.id,g53hidden:hiddenRow,revalidating_at:pending,cycle_archived_at:review.cycle_archived,cycle_exported_at:review.cycle_exported},true):'';
 const history=review.history||[];
 const stamp=(at,name,empty)=>at?`<b>${escapeHTML(name||'')}</b><small>Ditandatangani secara elektronik · ${fmtDT(at)}</small>`:`<i class="muted">${empty}</i>`;
 live();$('#content').innerHTML=`<div class="crumb no-print"><button class="btn ghost" data-act="ba-back">← Daftar BA</button></div>
 <div class="card ba-actions no-print">
  <div class="row"><b class="mono">${escapeHTML(h.ba_no)}</b>${pending?chip('RECOUNT','Sedang Revalidasi'):h.adj_at?chip('TALLY','Sudah di-adjust'):chip('SUBMITTED',h.mgr_at?'Siap di-adjust':(h.spv_at?'Menunggu Manager':'Menunggu SPV'))}</div>
  <div class="row">${pending?btn('Buka Validasi SPV','ba-to-validation','primary',{id:h.id}):''}${rvBtn}${canSpv?btn('Tanda tangan SPV','ba-sign','primary',{id:h.id,level:'SPV'}):''}${canMgr?btn('Setujui Manager','ba-sign','dark',{id:h.id,level:'MGR'}):''}${h.mgr_at&&!hiddenRow?btn('Export CSV Adjust','ba-adj-csv','dark'):''}${active&&!hiddenRow?btn('Unduh HTML','ba-download','ghost')+btn('Unduh CSV','ba-csv','ghost')+btn('Cetak / PDF','ba-print','ghost'):''}</div>
 </div>
 ${pending?`<div class="note warning no-print"><b>BA sedang Revalidasi.</b> Hasil BA lama ditahan. Lakukan koreksi di Validasi SPV, lalu Approve SO ulang. Setelah itu ringkasan BA akan diperbarui dan SPV harus menandatangani ulang. Alasan: ${escapeHTML(review.reason||'—')}</div>`:''}
 ${history.length?`<div class="note info no-print"><b>Riwayat Revalidasi (${n(history.length)}):</b> ${history.slice(0,3).map(x=>`#${n(x.revision)} · ${fmtDT(x.at)} · ${escapeHTML(x.user||'')} — ${escapeHTML(x.reason)}`).join(' | ')}</div>`:''}
 ${grand?`<div class="note info no-print"><b>BA Grand SO:</b> memuat seluruh item yang dihitung, baik selisih maupun sesuai sistem, sebagai acuan stok keseluruhan. CSV Adjust Moka tetap hanya berisi item selisih.${h.approver_name?` <b>Approver Manager: ${escapeHTML(h.approver_name)}</b>${h.approver===state.me.id?' (Anda)':''}.`:''}</div>`:''}
 ${mgrKet?`<div class="note warning no-print">${escapeHTML(mgrKet)}</div>`:''}
 ${canEditReason?`<div class="note info no-print">Kolom Alasan dapat dikoreksi per item sebelum tanda tangan SPV${grand?' (pada Grand SO semua item bisa diberi alasan/keterangan)':''}. Perubahan tersimpan otomatis setelah kolom ditinggalkan.</div>`:''}
 ${pending?'':`<div id="hppBox" class="no-print"></div>${baArticle(h,s,lines,total,false,canEditReason,grand)}`}`;
 if(!pending)hppBA(h,lines,grand,total);
 if(grand)s88Rpc('grand_satu_so',{p_cycle:h.id}).then(x=>{const el=$('.ba-actions');if(Number(x?.dibagi)&&el&&baState().open===h.id&&!$('#baSatu'))el.insertAdjacentHTML('afterend',`<div id="baSatu" class="note info no-print"><b>${n(x.dibagi)} SKU juga dihitung di Grand SO lain.</b> Stok sistemnya dibagi ke tiap SO, sehingga jumlah selisih semua BA sama dengan selisih stok sebenarnya.</div>`)}).catch(()=>{});
}
ACT['ba-revalidate']=async el=>{
 await baFlushReasons();
 const kunci=(el.dataset.kunci||'').split(' '),arsip=kunci.includes('ARSIP'),ekspor=kunci.includes('EXPORT');
 if(arsip&&!isAdmin())throw Error('Detail SO ini sudah dibersihkan dari aplikasi. Minta Admin menekan Revalidasi di BA ini; detailnya dikembalikan dulu, lalu bisa dikoreksi.');
 const reason=prompt('Alasan kekeliruan Validasi SPV (minimal 10 karakter):');
 if(reason===null)return;
 if(reason.trim().length<10||reason.trim().length>500)throw Error('Alasan revalidasi harus 10-500 karakter.');
 if(!confirm('Kembalikan BA ini ke VALIDASI SPV sebelum persetujuan Manager?\n\nPersetujuan SPV sebelumnya akan dicabut dan dicatat dalam audit. BA ditahan hingga SO di-Approve ulang; nomor BA tetap.'+(arsip?'\n\nDetail SO sudah dibersihkan, jadi dikembalikan dulu dari arsip.':'')+(ekspor?'\n\nCSV SO ini sudah pernah diexport. Setelah dikoreksi, export ulang dan jangan pakai CSV yang lama.':'')+'\n\nLanjutkan?'))return;
 if(arsip){
  const row=(baState().all||[]).find(x=>x.id===el.dataset.id),cid=row?.cycle_id||(await rpc('ba_revalidation_history',{p_ba:el.dataset.id})).cycle_id;
  if(!cid)throw Error('SO untuk BA ini tidak ditemukan. Tekan Refresh lalu coba lagi.');
  await rpc('archive_restore',{p_cycle:cid});
 }
 const args={p_ba:el.dataset.id,p_reason:reason.trim()};let r;
 try{r=await rpc(ekspor?'ba_revalidate_export':'ba_revalidate',args)}
 catch(ex){if(ekspor&&rpcMissing(ex,'ba_revalidate_export')){state.online=true;throw Error('Revalidasi untuk SO yang CSV-nya sudah diexport butuh SQL 202612310088_grand_satu_kesatuan.sql. Minta Admin menjalankannya di Supabase.')}throw ex}
 const b=baState();b.open=null;
 const v=state.validation;
 v.cycle=r.cycle_id;v.open=true;v.offset=0;v.search='';v.filter='VARIANCE';
 state.store=r.store_code;state.page='validation';
 toast('BA ditahan untuk Revalidasi. Perbaiki hasil SPV dan Approve ulang.');
 await refreshDashboard();await render();
};
ACT['ba-to-validation']=async el=>{
 const r=await rpc('ba_revalidation_history',{p_ba:el.dataset.id});
 if(!r.revalidating)throw Error('BA tidak lagi dalam proses revalidasi.');
 const row=(baState().all||[]).find(x=>x.id===el.dataset.id);
 const v=state.validation;
 v.cycle=r.cycle_id;v.open=true;v.offset=0;v.search='';v.filter='VARIANCE';
 state.store=row?.store_code||state.store;state.page='validation';
 baState().open=null;await render();
};
ACT['ba-open']=async el=>{Object.assign(baState(),{open:el.dataset.id,gab:null,gabV:null});await render()};
ACT['ba-back']=async()=>{await baFlushReasons();Object.assign(baState(),{open:null,gab:null,gabV:null});await render()};
ACT['ba-filter']=async el=>{baState().status=el.dataset.k;await baLukis()};
// Tuntaskan penyimpanan alasan sebelum tanda tangan, cetak atau ekspor.
const baReasonPending=new Set();
async function baFlushReasons(){
 const active=document.activeElement;
 if(active?.matches?.('.ba-reason-editor'))active.blur();
 await Promise.all([...baReasonPending]);
}
ACT['ba-print']=async()=>{await baFlushReasons();window.print()};
// Alasan adalah catatan per item pada BA. Otomatis mengambil hasil validasi
// bila belum pernah dikoreksi; koreksi hanya sebelum tanda tangan SPV.
CHG['ba-reason']=el=>{
 const reason=el.value.trim();
 const previous=el.dataset.saved||'';
 if(reason===previous)return;
 if(!reason){el.value=previous;if(!previous)return;throw Error('Alasan item tidak bisa dikosongkan setelah diisi.');}
 if(reason.length>500){el.value=previous;throw Error('Alasan maksimal 500 karakter.');}
 const task=(async()=>{
  try{
   let done=false;
   if(baReasonAnyAvailable){
    try{await rpc('ba_reason_set_any',{p_ba:baState().open,p_sku:el.dataset.sku,p_reason:reason});done=true}
    catch(ex){if(!rpcMissing(ex,'ba_reason_set_any'))throw ex;baReasonAnyAvailable=false}
   }
   if(!done)await rpc('ba_reason_set',{p_ba:baState().open,p_sku:el.dataset.sku,p_reason:reason});
   el.dataset.saved=reason;
   el.value=reason;
   const printable=el.closest('td')?.querySelector('.ba-reason-print');
   if(printable)printable.textContent=reason;
   toast('Alasan item tersimpan');
  }catch(err){el.value=previous;throw err;}
 })();
 baReasonPending.add(task);
 return task.finally(()=>baReasonPending.delete(task));
};
/* ---------- v82: beberapa BA Grand SO satu toko menjadi satu BA utuh, dengan rincian per PIC ---------- */
let baRinciState=null; // false = SQL 082 belum dijalankan
async function baRinci(ids){
 if(baRinciState!==false)try{const r=await rpc('ba_rinci',{p_bas:ids});baRinciState=true;return new Map(r.map(x=>[x.id,x]))}
 catch(ex){if(!rpcMissing(ex,'ba_rinci'))throw ex;baRinciState=false;state.online=true}
 throw Error('Jalankan SQL 202612300082_posisi_so_dan_ba_gabungan.sql di Supabase dulu untuk menggabungkan BA Grand SO.');
}
// Logo diperkecil dulu supaya file gabungan berisi banyak BA tetap ringan.
async function baLogo(){try{const im=new Image();im.src='logo.png';await im.decode();const c=document.createElement('canvas'),k=Math.min(1,128/Math.max(im.width,im.height));c.width=Math.round(im.width*k);c.height=Math.round(im.height*k);c.getContext('2d').drawImage(im,0,0,c.width,c.height);return c.toDataURL('image/png')}catch(e){return ''}}
function baHitung(lines){
 const s={total_skus:lines.length,tally_count:0,variance_count:0,sys_qty:0,abs_qty:0,net_qty:0,missing_value:0,surplus_value:0};
 for(const l of lines){const d=Number(l.diff_qty)||0,c=Number(l.unit_cost)||0;d===0?s.tally_count++:s.variance_count++;s.sys_qty+=Number(l.system_qty)||0;s.abs_qty+=Math.abs(d);s.net_qty+=d;if(d<0)s.missing_value-=d*c;else s.surplus_value+=d*c}
 return s;
}
/* v94: beberapa BA satu toko menjadi satu laporan: satu header, satu total, satu daftar item.
   Grand: SKU yang dihitung di beberapa pos menjadi satu baris, hitungan dan stok sistemnya dijumlahkan.
   Partial: tanggalnya berbeda-beda, jadi baris selisih tetap apa adanya dan hanya totalnya yang dijumlahkan. */
// Stok sistem SKU yang ada di beberapa pos dibagi antar SO saat Submit. SO yang Approved sebelum pembagian itu aktif
// mencatat stok penuh di setiap BA; penjumlahannya dobel, jadi dibandingkan dengan stok sistem aslinya.
async function baStokAsli(docs){
 const baris=new Map((baState().all||[]).map(x=>[x.id,x])),m=new Map(),perSo=new Map(),out=new Map();
 docs.forEach(d=>{const x=baris.get(d.header.id);d.semua.forEach(l=>{const q=Number(l.system_qty)||0;if(q<=0)return;const k=m.get(l.sku)||{n:0,t:'',so:null,q:0};k.n++;if(x?.cycle_id&&!x.cycle_archived_at&&String(d.header.started_at||'')>=k.t)Object.assign(k,{t:String(d.header.started_at||''),so:x.cycle_id,q});m.set(l.sku,k)})});
 for(const [sku,k] of m)if(k.n>1&&k.so){if(!perSo.has(k.so))perSo.set(k.so,[]);perSo.get(k.so).push(sku)}
 const minta=[];for(const [so,l] of perSo)for(let i=0;i<l.length;i+=500)minta.push([so,l.slice(i,i+500)]);
 const kerja=async()=>{for(let x;x=minta.shift();){const r=await s88Rpc('grand_satu_item',{p_cycle:x[0],p_skus:x[1]});if(!r)return;const a=new Map((r.items||[]).filter(y=>y.asli!=null).map(y=>[y.sku,Number(y.asli)]));x[1].forEach(k=>out.set(k,a.has(k)?a.get(k):m.get(k).q))}};
 await Promise.all([1,2,3,4].map(kerja));
 return out;
}
async function baGabung(docs,grand){
 const uniq=a=>[...new Set(a.filter(Boolean))],items=docs.slice().sort((a,b)=>String(a.header.started_at||'').localeCompare(String(b.header.started_at||''))||String(a.header.ba_no).localeCompare(String(b.header.ba_no)));
 if(grand&&items.some(d=>!d.grand))throw Error('Rincian seluruh item BA Grand SO belum bisa dibaca dari server. Tekan Refresh lalu coba lagi.');
 const asli=grand?await baStokAsli(items):new Map(),m=new Map(),grp=new Map();let dobel=0,banyak=0;
 items.forEach((d,i)=>d.semua.forEach(l=>{
  const k=grand?l.sku:l.sku+'\u0001'+i;if(!m.has(k))m.set(k,[]);m.get(k).push({...l,i});
  const g=i+'\u0001'+(l.pic||'');if(!grp.has(g))grp.set(g,[]);grp.get(g).push(l);
 }));
 const kali=new Map();if(!grand)items.forEach(d=>d.semua.forEach(l=>kali.set(l.sku,(kali.get(l.sku)||0)+1)));
 const rows=[...m.values()].map(v=>{
  const l=v[0];let sys=v.reduce((t,x)=>t+(Number(x.system_qty)||0),0);const act=v.reduce((t,x)=>t+(Number(x.actual_qty)||0),0),a=asli.get(l.sku);
  if(v.length>1)banyak++;if(a!=null&&sys>a){sys=a;dobel++}
  return{sku:l.sku,item_name:l.item_name,system_qty:sys,actual_qty:act,diff_qty:act-sys,unit_cost:v.find(x=>Number(x.unit_cost))?.unit_cost??l.unit_cost,reason:uniq(v.map(x=>String(x.reason||'').trim())).join(' / '),pic:uniq(v.map(x=>x.pic)).join(', '),ba:uniq(v.map(x=>String(x.i))).map(Number),tgl:!grand&&kali.get(l.sku)>1?fmtDT(items[l.i].header.started_at).split(',')[0]:''};
 }).sort((a,b)=>Math.abs(b.diff_qty)-Math.abs(a.diff_qty)||String(a.item_name).localeCompare(String(b.item_name)));
 const jml={};for(const k of ['total_skus','tally_count','variance_count','sys_qty','abs_qty','net_qty','missing_value','surplus_value'])jml[k]=items.reduce((t,d)=>t+(Number(d.summary?.[k])||0),0);
 let s=jml;
 if(grand){s=baHitung(rows);if(!rows.some(l=>Number(l.unit_cost)))Object.assign(s,{missing_value:jml.missing_value,surplus_value:jml.surplus_value})}
 else if(items.some(d=>d.summary?.sys_qty==null))delete s.sys_qty;
 // Baris CSV menyebut semua nomor BA yang memuat item itu.
 const kol=[],kolom=new Map(),dasar=items.map(d=>baKolom(d.header,grand));
 rows.forEach(l=>{const k=l.ba.join();if(!kolom.has(k)){kolom.set(k,kol.length);kol.push(dasar[0].map((_,c)=>uniq(l.ba.map(i=>dasar[i][c])).join(' | ')))}l.k=kolom.get(k)});
 const pics=grand?[...grp].map(([k,v])=>{const [i,pic]=k.split('\u0001');return{no:items[i].header.ba_no,pic,s:baHitung(v)}}):[];
 const h0=items[0].header;
 return{grand,items,rows,s,kol,pics,dobel,banyak,h:{id:h0.id,store_code:h0.store_code,store_name:h0.store_name,ba_no:`GABUNGAN-${h0.store_code}-${items.length}BA`}};
}
const baGabBaris=(rows,grand)=>rows.map(l=>{const d=Number(l.diff_qty)||0;return `<tr class="${grand&&d===0?'ba-tally':''}" data-b="${l.k}" data-p="${escapeHTML(l.pic||'')}"><td class="ba-item-name">${escapeHTML(l.item_name)}${l.tgl?`<small class="ba-pic-nm">SO ${escapeHTML(l.tgl)}</small>`:''}</td><td class="num">${n(l.system_qty)}</td><td class="num">${n(l.actual_qty)}</td><td class="num">${d===0?'0':signed(d)}</td><td class="ba-reason-cell"><span class="ba-reason-static">${escapeHTML(l.reason||'—')}</span></td></tr>`}).join('');
function baGabungHTML(g,logo,full,baris=g.rows){
 const {items,s,rows,grand}=g,ac=baAcc(s),uniq=a=>[...new Set(a.filter(Boolean))];
 const times=a=>{const t=uniq(a).sort();return !t.length?'—':fmtDT(t[0])===fmtDT(t[t.length-1])?fmtDT(t[0]):`${fmtDT(t[0])} s.d. ${fmtDT(t[t.length-1])}`};
 const sign=(at,nm,empty)=>{const ok=items.filter(x=>x.header[at]),by=new Map();ok.forEach(x=>{const k=x.header[nm]||'';if(!by.has(k))by.set(k,[]);by.get(k).push(x.header[at])});
  return [...by].map(([k,t])=>`<b>${escapeHTML(k)}</b><small>Ditandatangani secara elektronik · ${fmtDT(t.sort()[t.length-1])}${ok.length<items.length||by.size>1?` · ${n(t.length)} dari ${n(items.length)} BA`:''}</small>`).join('')+(ok.length<items.length?`<i class="muted">${empty}${ok.length?`: ${n(items.length-ok.length)} BA`:''}</i>`:'')};
 const adj=items.filter(x=>x.header.adj_at).length,h=g.h,pic=uniq(g.pics.map(x=>x.pic));
 return `<article class="ba-doc" ${full?`data-ba="${escapeHTML(JSON.stringify(g.kol))}"`:'id="baPrint"'}><header class="ba-head">${logo?`<img src="${logo}" alt=""/>`:''}<div><h2>BERITA ACARA STOCK OPNAME - ${grand?'GRAND':'PARTIAL'}</h2><p>${escapeHTML(h.store_name)}, gabungan ${n(items.length)} jadwal SO</p></div></header>
  <table class="ba-meta"><tr><td>Toko</td><td>${escapeHTML(h.store_name)} (${escapeHTML(h.store_code)})</td><td>Tanggal SO</td><td>${times(items.map(x=>x.header.started_at))}</td></tr>
  <tr><td>Dibuat oleh</td><td>${uniq(items.map(x=>x.header.created_name)).map(escapeHTML).join(', ')}</td><td>Tanggal BA</td><td>${times(items.map(x=>x.header.created_at))}</td></tr>
  <tr><td>Nomor BA</td><td class="ba-nomor" colspan="3">${items.map(x=>`<span>${escapeHTML(x.header.ba_no)}</span>`).join(' ')}</td></tr></table>
  <p class="ba-text">Telah dilakukan stock opname pada toko tersebut, dengan hasil keseluruhan sebagai berikut:</p>
  <table class="ba-sum"><tbody>
   <tr><td>Total Item dihitung</td><td class="num">${n(s.total_skus)}</td><td>Item sesuai sistem</td><td class="num">${n(s.tally_count)}</td></tr>
   <tr><td>Item selisih</td><td class="num">${n(s.variance_count)}</td><td><b>Akurasi by SKU</b></td><td class="num">${ac.sku}</td></tr>
   <tr><td>Stok sistem</td><td class="num">${ac.sys}</td><td>Selisih qty${ac.rinci}</td><td class="num">${ac.abs}</td></tr>
   <tr><td>Net selisih qty</td><td class="num">${signed(s.net_qty)}</td><td><b>Akurasi by QTY</b></td><td class="num">${ac.qty}</td></tr>
   ${baNilai(full)}</tbody></table>
  ${g.banyak&&grand?`<p class="ba-text">${n(g.banyak)} item dihitung di lebih dari satu jadwal. Hitungannya dijumlahkan menjadi satu baris.${g.dobel?` Stok sistem ${n(g.dobel)} item tercatat penuh di beberapa BA; di sini dihitung satu kali.`:''}</p>`:''}
  ${rows.length?`<p class="ba-text">${grand?`Daftar seluruh item yang dihitung (${n(rows.length)} item: ${n(s.variance_count)} selisih, ${n(s.tally_count)} sesuai sistem; item selisih di urutan atas):`:`Daftar item selisih (${n(rows.length)} baris):`}</p>
  ${full?'':'<div id="baGabAlat" class="no-print"></div>'}
  <div class="tablewrap ba-lines"><table><colgroup><col style="width:34%"/><col style="width:9%"/><col style="width:9%"/><col style="width:7%"/><col style="width:41%"/></colgroup><thead><tr><th>Nama item</th><th class="num">System</th><th class="num">Actual</th><th class="num">Selisih</th><th>Alasan</th></tr></thead><tbody>${baGabBaris(baris,grand)}</tbody></table></div>${full?'':'<div id="baGabLagi" class="no-print"></div>'}`:'<p class="ba-text">Tidak ada selisih. Seluruh item sesuai dengan sistem.</p>'}
  ${pic.length?`<details class="ba-rinci"><summary>Rincian per PIC</summary><div class="tablewrap ba-pic"><table><thead><tr><th>PIC</th><th>Nomor BA</th><th class="num">Item</th><th class="num">Sesuai</th><th class="num">Selisih</th><th class="num">Akurasi SKU</th><th class="num">Stok sistem</th><th class="num">Selisih qty</th><th class="num">Net</th><th class="num">Akurasi QTY</th></tr></thead><tbody>
  ${g.pics.map(x=>{const c=baAcc(x.s);return `<tr><td><b>${escapeHTML(x.pic||'—')}</b></td><td class="mono">${escapeHTML(x.no)}</td><td class="num">${n(x.s.total_skus)}</td><td class="num">${n(x.s.tally_count)}</td><td class="num">${n(x.s.variance_count)}</td><td class="num"><b>${c.sku}</b></td><td class="num">${n(x.s.sys_qty)}</td><td class="num">${n(x.s.abs_qty)}</td><td class="num">${signed(x.s.net_qty)}</td><td class="num"><b>${c.qty}</b></td></tr>`}).join('')}</tbody></table></div></details>`:''}
  <div class="ba-sign"><div><span>SPV Toko</span><div class="ba-stamp">${sign('spv_at','spv_name','Belum ditandatangani')}</div></div><div><span>Manager</span><div class="ba-stamp">${sign('mgr_at','mgr_name','Belum disetujui')}</div></div></div>
  ${adj?`<p class="ba-adjnote">Sudah di-adjust di sistem: ${n(adj)} dari ${n(items.length)} BA</p>`:''}</article>`;
}
// Dokumen dikelompokkan per toko dan jenis SO. Satu kelompok = satu laporan.
async function baKelompok(docs,jenis){
 const m=new Map();docs.forEach(d=>{const j=jenis.get(d.header.id),k=d.header.store_code+'|'+j;if(!m.has(k))m.set(k,{j,d:[]});m.get(k).d.push(d)});
 const out=[];for(const x of m.values())out.push(x.d.length>1?{gab:await baGabung(x.d,x.j==='GRAND')}:{satu:x.d[0]});
 return out;
}
/* Laporan gabungan di layar. Baris ditampilkan bertahap supaya tetap ringan di HP; file dan cetakan selalu lengkap. */
const GAB_F={ALL:['Semua',()=>true],BEDA:['Selisih',l=>l.diff_qty!==0],KURANG:['Kurang',l=>l.diff_qty<0],LEBIH:['Lebih',l=>l.diff_qty>0],PAS:['Sesuai',l=>l.diff_qty===0]};
function baGabLukis(){
 const v=baState().gabV,box=$('#baPrint .ba-lines tbody');if(!v||!box)return;
 const q=v.q.trim().toUpperCase().split(/\s+/).filter(Boolean),l=v.g.rows.filter(x=>GAB_F[v.f][1](x)&&q.every(k=>String(x.item_name).toUpperCase().includes(k)));
 box.innerHTML=baGabBaris(l.slice(0,v.k),v.g.grand)||'<tr><td colspan="5" class="empty">Tidak ada item yang cocok.</td></tr>';
 $('#baGabLagi').innerHTML=l.length>v.k?`<span class="muted small">Tampil ${n(v.k)} dari ${n(l.length)} item</span>${btn('Tampilkan lagi','ba-gab-lagi','outline sm')}`:'';
 $$('#baGabAlat [data-act="ba-gab-f"]').forEach(e=>e.classList.toggle('on',e.dataset.v===v.f));
}
async function loadBAGabung(){
 const live=viewTicket(),b=baState(),ids=b.gab,{docs,jenis}=await baIsi(ids),g=await baGabung(docs,jenis.get(docs[0].header.id)==='GRAND');
 live();const v=b.gabV={g,f:'ALL',q:'',k:200},h=g.h,pilih=new Set(ids),t=g.items.map(x=>+new Date(x.header.started_at)),jauh=3*864e5;
 const sisa=g.grand?(b.all||[]).filter(x=>x.store_code===h.store_code&&x.so_type==='GRAND'&&!pilih.has(x.id)&&+new Date(x.created_at)>=Math.min(...t)-jauh&&+new Date(x.created_at)<=Math.max(...t)+jauh).length:0;
 $('#content').innerHTML=`<div class="crumb no-print"><button class="btn ghost" data-act="ba-back">← Daftar BA</button></div>
 <div class="card ba-actions no-print"><div class="row"><b>${escapeHTML(h.store_name)}</b><span class="chip blue"><i></i>Gabungan ${n(ids.length)} BA</span></div>
  <div class="row">${btn('Unduh HTML','ba-gab-html','dark')}${btn('Unduh CSV','ba-gab-csv','ghost')}${btn('Cetak / PDF','ba-gab-cetak','ghost')}</div></div>
 ${sisa?`<div class="note warning no-print">Masih ada <b>${n(sisa)} BA Grand SO</b> toko ini yang tidak dipilih, jadi totalnya belum mencakup seluruh SO.</div>`:''}
 <div id="hppBox" class="no-print"></div>${baGabungHTML(g,'logo.png',false,[])}`;
 const a=$('#baGabAlat');if(a)a.innerHTML=`<div class="ba-tabs">${Object.entries(GAB_F).filter(([k])=>g.grand||k!=='PAS'&&k!=='BEDA').map(([k,[l,f]])=>`<button class="tab" data-act="ba-gab-f" data-v="${k}">${l} <b>${n(g.rows.filter(f).length)}</b></button>`).join('')}</div><input id="baGabQ" class="input" type="search" placeholder="Cari nama item" aria-label="Cari nama item"/>`;
 let tm;$('#baGabQ')?.addEventListener('input',e=>{clearTimeout(tm);tm=setTimeout(()=>{v.q=e.target.value;v.k=200;baGabLukis()},150)});
 baGabLukis();hppBA(h,g.rows,g.grand,g.rows.length);
}
ACT['ba-gab-f']=async el=>{Object.assign(baState().gabV,{f:el.dataset.v,k:200});baGabLukis()};
ACT['ba-gab-lagi']=async()=>{baState().gabV.k+=500;baGabLukis()};
ACT['ba-gab-html']=async()=>baDownload(baState().gab);
ACT['ba-gab-csv']=async()=>baIsiCsv(baState().gab);
ACT['ba-gab-cetak']=async()=>{const v=baState().gabV,lama={f:v.f,q:v.q,k:v.k};Object.assign(v,{f:'ALL',q:'',k:Infinity});baGabLukis();try{window.print()}finally{Object.assign(v,lama);baGabLukis()}};

/* ---------- v84: file HTML memakai template dan CSS yang sama dengan detail BA di aplikasi ----------
   CSS diambil dari style.css yang sedang terpasang: hanya aturan yang benar-benar dipakai BA. Jadi bila tampilan
   detail BA berubah, file unduhan ikut sama tanpa salinan CSS kedua. */
function baCss(body){
 const d=new DOMParser().parseFromString(`<body class="ba-file">${body}</body>`,'text/html');
 // Untuk mencocokkan aturan cukup beberapa baris contoh dari setiap tabel.
 d.querySelectorAll('.ba-lines tbody').forEach(t=>{const keep=new Set([...t.rows].slice(0,2).concat([...t.querySelectorAll('.ba-tally')].slice(0,1)));[...t.rows].forEach(x=>keep.has(x)||x.remove())});
 const pick=rules=>[...rules].map(q=>{
  if(q.selectorText){try{return !/:(hover|focus|active)/.test(q.selectorText)&&d.querySelector(q.selectorText)?q.cssText:''}catch(e){return ''}}
  if(q.media&&q.cssRules){const x=pick(q.cssRules);return x?`@media ${q.media.mediaText}{${x}}`:''}
  return '';
 }).join('');
 return [...document.styleSheets].map(x=>{try{return pick(x.cssRules)}catch(e){return ''}}).join('\n');
}
// Kolom CSV isi BA. Baris BA: nomor, jenis, kode toko, toko, tanggal SO, status.
const BA_KOLOM=['No BA','Jenis','Kode Toko','Toko','Tanggal SO','Status BA','PIC','Nama Item','System','Actual','Selisih','Hasil','Alasan'];
const baKolom=(h,grand)=>[h.ba_no,baJenis(h,grand),h.store_code,h.store_name,h.started_at?new Date(h.started_at).toLocaleDateString('sv-SE',{timeZone:'Asia/Makassar'}):'',h.adj_at?'Sudah di-adjust':h.mgr_at?'Disetujui Manager':h.spv_at?'Menunggu Manager':'Menunggu SPV'];
// Dua fungsi ini juga ditulis ke dalam file HTML. Nama fungsi berubah saat app.js dikecilkan, jadi jangan memanggil fungsi lain dari aplikasi.
function csvTeks(rows){return '\uFEFF'+rows.map(r=>r.map(v=>typeof v==='number'?String(v):'"'+String(v??'').replace(/^[=+@]/,"'$&").replaceAll('"','""')+'"').join(',')).join('\r\n')}
function baFileJs(csvTeks,kolom,nama){
 const angka=t=>Number(t.textContent.replace(/[^\d-]/g,''))||0;
 document.getElementById('bfCsv').onclick=()=>{
  const rows=[kolom];
  document.querySelectorAll('.ba-doc').forEach(a=>{
   const ba=JSON.parse(a.dataset.ba);
   a.querySelectorAll('.ba-lines tbody tr').forEach(t=>{const c=t.cells,d=angka(c[3]),al=c[4].textContent.trim();rows.push([...ba[t.dataset.b||0],t.dataset.p||'',c[0].firstChild.textContent,angka(c[1]),angka(c[2]),d,d?'SELISIH':'SESUAI',al==='—'?'':al])});
  });
  const u=URL.createObjectURL(new Blob([csvTeks(rows)],{type:'text/csv;charset=utf-8'})),l=document.createElement('a');l.href=u;l.download=nama;l.click();setTimeout(()=>URL.revokeObjectURL(u),2000);
 };
 document.getElementById('bfPrint').onclick=()=>print();
}
// Isi BA dari server. rinci = baris per PIC (SQL 082); baris BA tetap dipakai bila rinciannya tidak lengkap.
async function baIsi(ids){
 const docs=await rpc('ba_export',{p_bas:ids}),jenis=new Map((baState().all||[]).map(x=>[x.id,x.so_type]));
 const all=await baAllLines(docs.map(d=>d.header.id));
 docs.forEach(d=>{const id=d.header.id;if(!jenis.get(id))jenis.set(id,all.has(id)?'GRAND':'PARTIAL')});
 const grand=docs.filter(d=>jenis.get(d.header.id)==='GRAND').map(d=>d.header.id);
 let rinci=new Map();
 if(grand.length)try{rinci=await baRinci(grand)}catch(ex){console.warn('PIC BA:',ex?.message)} // nama PIC hanya tambahan
 for(const d of docs){
  const a=all.get(d.header.id),x=rinci.get(d.header.id)?.lines;
  d.grand=!!a;d.semua=a||d.lines;
  if(x&&x.length>=d.semua.length){const pic=new Map(x.map(y=>[y.sku,y]));d.semua=d.semua.map(l=>({...l,pic:pic.get(l.sku)?.pic||'',unit_cost:l.unit_cost??pic.get(l.sku)?.unit_cost}))}
 }
 return{docs,jenis,rinci};
}
const baNamaFile=(docs,pre='')=>docs.length===1?pre+docs[0].header.ba_no.replace(/[\/\\]+/g,'-'):new Set(docs.map(d=>d.header.store_code)).size===1?`${pre}BA_${docs[0].header.store_code}_${iso(new Date())}_${docs.length}BA`:`${pre}BA_GABUNGAN_${iso(new Date())}_${docs.length}BA`;
// CSV berisi baris yang sama dengan BA: Grand seluruh item, Partial item selisih. Tidak menandai BA sudah diekspor.
async function baIsiCsv(ids){
 await baFlushReasons();
 if(!ids.length)throw Error('Tidak ada BA yang siap diunduh pada pilihan ini.');
 const {docs,jenis}=await baIsi(ids),kel=await baKelompok(docs,jenis),rows=[BA_KOLOM];
 kel.forEach(({gab,satu:d})=>{
  if(gab)return gab.rows.forEach(l=>rows.push([...gab.kol[l.k],l.pic,l.item_name,l.system_qty,l.actual_qty,l.diff_qty,l.diff_qty?'SELISIH':'SESUAI',l.reason]));
  const h=baKolom(d.header,d.grand);d.semua.forEach(l=>{const s=Number(l.diff_qty)||0;rows.push([...h,l.pic||'',l.item_name,Number(l.system_qty)||0,Number(l.actual_qty)||0,s,s?'SELISIH':'SESUAI',l.reason||''])})});
 if(rows.length===1)throw Error('BA ini tidak punya item selisih, jadi tidak ada baris untuk CSV.');
 baSaveFile(csvTeks(rows),baNamaFile(docs)+'.csv','text/csv;charset=utf-8');
 toast(`CSV BA diunduh: ${n(docs.length)} BA, ${n(rows.length-1)} item.`);
}
// Unduh BA (lengkap) sebagai satu file HTML. Dibuat di browser, tidak disimpan di server.
async function baDownload(ids){
 await baFlushReasons();
 if(!ids.length){toast('Pilih BA dulu.',true);return}
 // v94: BA dari toko dan jenis SO yang sama menjadi satu laporan. BA tunggal tetap seperti detailnya.
 const {docs,jenis}=await baIsi(ids),kel=await baKelompok(docs,jenis),gabung=kel.filter(x=>x.gab),masuk=gabung.flatMap(x=>x.gab.items),logo=await baLogo();
 const body=kel.map(({gab,satu:d})=>`<section class="ba-page">${gab?baGabungHTML(gab,logo,true):baArticle(d.header,d.summary,d.semua,d.grand?d.semua.length:(d.summary.variance_count||0),true,false,d.grand,logo)}</section>`).join('');
 const nama=baNamaFile(docs),title=docs.length===1?docs[0].header.ba_no:gabung.length===1&&kel.length===1?`BA gabungan ${docs[0].header.store_name}`:`BA gabungan ${docs.length} BA`;
 const bar=`<div class="bf-bar no-print"><b>${escapeHTML(title)}</b><span><button id="bfCsv" type="button">Unduh CSV</button><button id="bfPrint" type="button">Cetak / PDF</button></span></div>`;
 const js=`(${baFileJs})(${csvTeks},${JSON.stringify(BA_KOLOM)},${JSON.stringify(nama+'.csv')});`.replace(/<\//g,'<\\/');
 const html=`<!doctype html><html lang="id"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>${escapeHTML(title)}</title><style>${baCss(bar+body)}</style></head><body class="ba-file">${bar}${body}<script>${js}</script></body></html>`;
 baSaveFile(html,nama+'.html','text/html;charset=utf-8');
 await rpc('ba_mark_exported',{p_bas:ids});
 toast(gabung.length?`${n(masuk.length)} BA digabung menjadi ${n(gabung.length)} laporan${docs.length>masuk.length?`, ${n(docs.length-masuk.length)} BA lain tetap terpisah`:''}. Semua ditandai sudah diekspor.`:`${n(docs.length)} BA diunduh dan ditandai sudah diekspor.`);
}
// CSV adjust untuk Moka: No BA, Item Name, Qty Selisih (hanya item yang selisih). Satu file gabungan.
// Kode Note: SO.G untuk Grand SO, SO.P untuk Partial SO.
function baAdjNote(h,grand){
 const d=new Date(h.created_at);
 const p=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Makassar',day:'2-digit',month:'2-digit',year:'numeric'}).formatToParts(d);
 const g=t=>p.find(x=>x.type===t)?.value||'';
 return `ADJ SO.${grand?'G':'P'} ${String(h.store_code||'').replace(/-/g,' ')} ${g('day')}/${g('month')}/${g('year')}`;
}
function baAdjCsvText(docs,jenis){
 const rows=[['No BA','Item Name','Qty Selisih','Note']];
 docs.forEach(d=>{const note=baAdjNote(d.header,jenis.get(d.header.id)==='GRAND');d.lines.forEach(l=>rows.push([d.header.ba_no,l.item_name,l.diff_qty,note]))});
 return '\uFEFF'+rows.map(r=>r.map(v=>typeof v==='number'?String(v):'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n');
}
function baSaveFile(text,fname,type){
 const u=URL.createObjectURL(new Blob([text],{type}));
 const a=document.createElement('a');a.href=u;a.download=fname;document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(u),2000);
}
async function baAdjCsv(ids){
 await baFlushReasons();
 if(!ids.length){toast('Tidak ada BA yang sudah disetujui Manager pada pilihan ini.',true);return}
 const docs=await rpc('ba_export',{p_bas:ids});
 const rowsN=docs.reduce((t,d)=>t+d.lines.length,0);
 const fname=docs.length===1?'ADJ_'+docs[0].header.ba_no.replace(/[\/\\]+/g,'-')+'.csv':`ADJ_GABUNGAN_${iso(new Date())}_${docs.length}BA.csv`;
 const jenis=new Map((baState().all||[]).map(x=>[x.id,x.so_type])),cari=docs.map(d=>d.header.id).filter(id=>!jenis.get(id));
 if(cari.length){const all=await baAllLines(cari);cari.forEach(id=>jenis.set(id,all.has(id)?'GRAND':'PARTIAL'))}
 baSaveFile(baAdjCsvText(docs,jenis),fname,'text/csv;charset=utf-8');
 toast(`CSV adjust diunduh: ${n(docs.length)} BA, ${n(rowsN)} baris selisih.`);
}
ACT['ba-adj-csv']=async()=>{await baAdjCsv([baState().open])};
async function baMark(ids,done){
 if(!ids.length){toast('Tidak ada BA yang bisa diproses.',true);return}
 const r=await rpc('ba_adjust_bulk',{p_bas:ids,p_done:done});
 toast(`${n(r.done)} BA ${done?'ditandai sudah di-adjust':'tanda adjust dibatalkan'}${r.skipped?` (${n(r.skipped)} dilewati)`:''}.`);
}
ACT['ba-csv']=async()=>baIsiCsv([baState().open]);
ACT['ba-download']=async()=>{await baDownload([baState().open]);await render()};
// Satu pintu untuk semua aksi massal. Cakupan: BA yang dicentang, atau semua BA di filter bila tidak ada centang.
const cntSafeBA=rows=>rows.filter(x=>!x.revalidating_at&&x.so_status==='APPROVED');
ACT['ba-run']=async el=>{
 await baFlushReasons();
 const b=baState();const k=el.dataset.do;
 const picked=(b.all||[]).filter(x=>b.sel.has(x.id));
 // BA yang hanya terlihat karena ditugaskan sebagai approver: hanya bisa disetujui Manager.
 const scope=k==='sign-mgr'?picked:picked.filter(x=>!x.g53hidden);
 if(!picked.length)return toast('Pilih BA terlebih dahulu dengan mencentangnya.',true);
 if(k==='lihat'){
  const l=cntSafeBA(scope),jns=x=>x.store_code+'|'+(b.hasMeta?soTypeOf(x):'');
  if(l.length<2)throw Error('Pilih minimal dua BA yang sudah Approved.');
  if(l.some(x=>jns(x)!==jns(l[0])))throw Error('Gabungan hanya untuk satu toko. Pilih toko di saringan, lalu centang BA-nya.');
  b.gab=l.map(x=>x.id);
 }else if(k==='html'){
  if(!cntSafeBA(scope).length)throw Error('Tidak ada BA yang siap diekspor. Selesaikan revalidasi terlebih dahulu.');
  await baDownload(scope.filter(x=>!x.revalidating_at&&x.so_status==='APPROVED').map(x=>x.id));
 }else if(k==='isi'){
  await baIsiCsv(cntSafeBA(scope).map(x=>x.id));return;
 }else if(k==='sign-spv'||k==='sign-mgr'){
  const lv=k==='sign-spv'?'SPV':'MGR';
  const ids=scope.filter(x=>!x.revalidating_at&&x.so_status==='APPROVED'&&(lv==='SPV'?!x.spv_at:(x.spv_at&&!x.mgr_at&&(state.me.role==='admin'||x.spv_by!==state.me.id)&&baCanMgr(x)))).map(x=>x.id);
  if(!ids.length)return toast(lv==='MGR'?'Tidak ada BA yang bisa Anda setujui. BA harus sudah ditandatangani SPV dan belum disetujui.':'Tidak ada BA yang bisa ditandatangani pada cakupan ini.',true);
  if(!confirm(`${lv==='SPV'?'Tanda tangani':'Setujui'} ${n(ids.length)} BA sebagai ${lv==='SPV'?'SPV':'Manager'}? Nama dan waktu Anda akan tercatat.`))return;
  const r=lv==='MGR'?await baMgrSign(ids):await rpc('ba_sign_bulk',{p_bas:ids,p_level:lv});
  toast(`${n(r.done)} BA ${lv==='SPV'?'ditandatangani SPV':'disetujui Manager'}${r.skipped?` (${n(r.skipped)} dilewati${r.reasons?.[0]?': '+r.reasons[0]:''})`:''}.`,!r.done);
 }else if(k==='csv'){
  await baAdjCsv(scope.filter(x=>x.mgr_at).map(x=>x.id));
 }else if(k==='mark'){
  const ids=scope.filter(x=>x.mgr_at&&!x.adj_at).map(x=>x.id);
  if(!picked.length&&!confirm(`Tandai ${n(ids.length)} BA sebagai sudah di-adjust?`))return;
  await baMark(ids,true);
 }else if(k==='unmark'){
  await baMark(picked.filter(x=>x.adj_at).map(x=>x.id),false);
 }else if(k==='clean'){
  const ids=picked.filter(x=>x.exported_at).map(x=>x.id);
  if(!ids.length)return toast('Pilih BA yang sudah diekspor.',true);
  if(!confirm(`Bersihkan ${n(ids.length)} BA dari database?\n\nPastikan file sudah tersimpan di Google Drive. Setelah dibersihkan, detail BA tidak bisa dibuka lagi di aplikasi.`))return;
  const c=await rpc('ba_clean',{p_bas:ids});b.sel.clear();toast(`${n(c)} BA dibersihkan dari database.`);
 }
 await render();
};
ACT['ba-clear-sel']=async()=>{baState().sel.clear();await baLukis()};
CHG['ba-pick']=async el=>{const b=baState();b.sel=b.sel||new Set();el.checked?b.sel.add(el.dataset.id):b.sel.delete(el.dataset.id);await baLukis()};
CHG['ba-pick-all']=async el=>{const b=baState();b.sel=b.sel||new Set();baFiltered(b).forEach(x=>el.checked?b.sel.add(x.id):b.sel.delete(x.id));await baLukis()};
CHG['ba-store']=async el=>{const b=baState();b.store=el.value;await baLukis()};

ACT['ba-create']=async el=>{const r=await rpc('ba_create',{p_cycle:el.dataset.id});if(state.validation.baCycle!==el.dataset.id)toast(r.existed?`BA sudah ada: ${r.ba_no}`:'BA dibuat. Nomornya tertera di BA ini.');const b=baState();b.open=r.id;state.validation.open=false;state.page='ba';await render()};
ACT['ba-sign']=async el=>{await baFlushReasons();const lv=el.dataset.level;if(!confirm(lv==='SPV'?`Tanda tangani BA ini sebagai SPV? Nama dan waktu Anda akan tercatat.`:'Setujui BA ini sebagai Manager? Nama dan waktu Anda akan tercatat.'))return;if(lv==='MGR'){const r=await baMgrSign([el.dataset.id]);if(!r.done)throw Error('BA tidak bisa disetujui: '+((r.reasons||[])[0]||'sudah disetujui atau belum ditandatangani SPV.'))}else await rpc('ba_sign',{p_ba:el.dataset.id,p_level:lv});toast('BA berhasil ditandatangani.');await render()};
CHG['ba-adj']=async el=>{await rpc('ba_adjust',{p_ba:el.dataset.id,p_done:el.checked});toast(el.checked?'BA ditandai sudah di-adjust.':'Tanda adjust dibatalkan.');await render()};

// ===== Ganti password (akun sendiri) dan kirim link reset (Admin) =====
function openPassModal(forced=false){
 if($('#passModal'))return;
 const ov=document.createElement('div');ov.id='passModal';ov.className='modal-bg';
 ov.innerHTML=`<div class="modal" style="max-width:420px">
  <div class="modal-head"><div><h3>${forced?'Buat password baru':'Ganti password'}</h3><p>${forced?'Anda membuka link reset password. Masukkan password baru untuk akun Anda.':'Password baru berlaku untuk login berikutnya.'}</p></div>${forced?'':'<button class="btn ghost" data-act="pass-close" aria-label="Tutup">✕</button>'}</div>
  <div style="display:grid;gap:10px;padding:4px 2px">
   <label class="field"><span>Password baru</span><input class="input" id="pNew" type="password" minlength="6" autocomplete="new-password"/></label>
   <label class="field"><span>Ulangi password baru</span><input class="input" id="pNew2" type="password" minlength="6" autocomplete="new-password"/></label>
   <small class="muted">Minimal 6 karakter.</small>
  </div>
  <div class="modal-foot">${forced?'':'<button class="btn outline" data-act="pass-close">Batal</button>'}<button class="btn primary" id="pSave">Simpan password</button></div>
 </div>`;
 document.body.appendChild(ov);
 $('#pSave').onclick=async()=>{
  const p1=$('#pNew').value,p2=$('#pNew2').value;
  if(p1.length<6)return toast('Password minimal 6 karakter.',true);
  if(p1!==p2)return toast('Konfirmasi password tidak sama.',true);
  const btn=$('#pSave');btn.disabled=true;
  try{const {error}=await sb.auth.updateUser({password:p1});if(error)throw error;toast('Password berhasil diganti.');$('#passModal')?.remove()}
  catch(ex){toast(ex.message,true);btn.disabled=false}
 };
}
ACT['pass-open']=async()=>openPassModal(false);
ACT['pass-close']=async()=>{$('#passModal')?.remove()};
ACT['user-reset']=async el=>{
 const email=el.dataset.email;
 if(!confirm(`Kirim link reset password ke ${email}?\n\nUser akan menerima email dan membuat password baru sendiri.`))return;
 const {error}=await sb.auth.resetPasswordForEmail(email,{redirectTo:location.href.split('?')[0].split('#')[0]});
 if(error)return toast(error.message,true);
 toast(`Link reset dikirim ke ${email}.`);
};
function openAdminPass(id,email,name){
 if($('#admPassModal'))return;
 const ov=document.createElement('div');ov.id='admPassModal';ov.className='modal-bg';
 ov.innerHTML=`<div class="modal" style="max-width:420px">
  <div class="modal-head"><div><h3>Ubah password</h3><p>${escapeHTML(name||email)} · <span class="mono small">${escapeHTML(email)}</span></p></div><button class="btn ghost" data-act="adm-pass-close" aria-label="Tutup">✕</button></div>
  <div style="display:grid;gap:10px;padding:4px 2px">
   <label class="field"><span>Password baru</span><input class="input" id="apNew" type="password" minlength="6" autocomplete="new-password"/></label>
   <label class="field"><span>Ulangi password baru</span><input class="input" id="apNew2" type="password" minlength="6" autocomplete="new-password"/></label>
   <small class="muted">Minimal 6 karakter. Sesi user tersebut dicabut, jadi harus login ulang dengan password baru.</small>
  </div>
  <div class="modal-foot"><button class="btn outline" data-act="adm-pass-close">Batal</button><button class="btn primary" id="apSave">Simpan password</button></div>
 </div>`;
 document.body.appendChild(ov);
 $('#apSave').onclick=async()=>{
  const p1=$('#apNew').value,p2=$('#apNew2').value;
  if(p1.length<6)return toast('Password minimal 6 karakter.',true);
  if(p1!==p2)return toast('Konfirmasi password tidak sama.',true);
  const btn=$('#apSave');btn.disabled=true;
  try{await rpc('admin_set_password',{p_user:id,p_password:p1});toast('Password '+email+' berhasil diubah.');$('#admPassModal')?.remove()}
  catch(ex){toast(ex.message,true);btn.disabled=false}
 };
}
ACT['admin-pass']=async el=>openAdminPass(el.dataset.id,el.dataset.email,el.dataset.name);
ACT['adm-pass-close']=async()=>{$('#admPassModal')?.remove()};
ACT['admin-active']=async el=>{
 const on=el.dataset.on==='1',email=el.dataset.email||'';
 const msg=on?`Nonaktifkan ${email}?\n\nUser tidak bisa login atau memakai aplikasi sampai diaktifkan lagi.`:`Aktifkan kembali ${email}?`;
 if(!confirm(msg))return;
 await rpc('admin_set_active',{p_user:el.dataset.id,p_active:!on});
 toast(on?'Akun dinonaktifkan.':'Akun diaktifkan.');await render();
};
ACT['admin-delete']=async el=>{
 const email=el.dataset.email||'';
 if(!confirm(`HAPUS PERMANEN akun ${email}?\n\nLogin dan akun akan dihapus dan tidak bisa dikembalikan.\nJika akun punya riwayat SO/upload/BA, penghapusan ditolak dan akun tetap nonaktif.`))return;
 await rpc('admin_delete_user',{p_user:el.dataset.id});
 toast('Akun dihapus permanen.');await render();
};
sb.auth.onAuthStateChange((ev,session)=>{if(ev==='PASSWORD_RECOVERY')setTimeout(()=>openPassModal(true),400);sessEvent(ev,session)});

/* ---------- v50: versi aplikasi per perangkat, sinkron otomatis, Ringkasan SO, Arsip Google Drive ----------
   Penyebab beda tampilan master vs toko yang ditangani:
   1) Halaman yang dibiarkan terbuka tidak memuat ulang data bila broadcast realtime terlewat (HP sleep,
      sinyal putus). Sekarang data dimuat ulang saat tab aktif kembali, saat online lagi, dan tiap 2 menit
      (hanya halaman daftar, tidak saat sedang mengetik). Subjudul menampilkan jam data terakhir.
   2) Perangkat yang masih memakai versi lama. Aplikasi membaca version.json (tanpa cache); bila ada versi
      baru, muncul banner dan aplikasi memuat ulang sendiri saat aman. Versi tiap perangkat dilaporkan ke
      server dan bisa dipantau di menu Versi Aplikasi.
   3) Daftar SO Admin/SPV dibatasi 1000 baris tanpa urutan (SQL 050 menambal). */
const CLIENT_KEY='tsiSO_client';
function clientId(){
 let id='';try{id=localStorage.getItem(CLIENT_KEY)||''}catch(e){}
 if(!/^[\w-]{8,64}$/.test(id)){id='dev-'+(crypto.randomUUID?crypto.randomUUID():(Math.random().toString(36).slice(2)+Date.now().toString(36)));try{localStorage.setItem(CLIENT_KEY,id)}catch(e){}}
 return id;
}
state.latestVersion='';state.freshAt=0;state.sum={cycle:'',from:'schedule'};
let v50Timer=null,v50Started=false,v50Ticks=0,v50LastVisible=0;
const SAFE_RELOAD_PAGES=new Set(['dashboard','schedule','tracking','repeat','export','versions','drive','summary','coverage']);
const AUTO_REFRESH_PAGES=new Set(['dashboard','schedule','export','versions','drive','summary']);
function isTypingAny(){const a=document.activeElement;return !!(a&&a.closest&&a.closest('#content, .modal')&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))}
const modalOpen=()=>!!document.querySelector('.modal')||!!state.builder;
function canAutoRefresh(){
 if(!state.me||isTypingAny()||upRows.length||hppFile||modalOpen())return false;
 if(AUTO_REFRESH_PAGES.has(state.page))return true;
 if(state.page==='validation')return !state.validation.open;
 if(state.page==='ba')return !(state.ba&&(state.ba.open||state.ba.gab));
 return false;
}
function markFresh(){
 state.freshAt=Date.now();
 const el=$('#topSubtitle');if(!el)return;
 const m=PAGE[state.page]||PAGE.dashboard;
 el.innerHTML=`<span title="${escapeHTML(m[1])}">${escapeHTML(m[1])}</span><b> · data ${new Date().toLocaleTimeString('id-ID',{hour:'2-digit',minute:'2-digit'})} · ${APP_VERSION.split("-").pop()}</b>`;
}
async function quietRender(){const y=window.scrollY;state.quiet=true;try{await render()}catch(e){}finally{state.quiet=false}window.scrollTo(0,y)}
async function refreshAll(){invalidateReportCache();try{await refreshDashboard()}catch(e){}await quietRender()}
async function fetchLatestVersion(){
 try{const r=await fetch('version.json?t='+Date.now(),{cache:'no-store'});if(!r.ok)return '';const j=await r.json();return String(j.version||'').slice(0,40)}catch(e){return ''}
}
function hardReload(v){const u=new URL(location.href);u.searchParams.set('v',v||String(Date.now()));location.replace(u.toString())}
// Cegah muat ulang berulang: auto-reload untuk versi yang sama hanya sekali per 10 menit per tab
// (mis. CDN GitHub Pages belum selesai menyebar file baru). Setelah itu cukup banner.
function autoReloadAllowed(v){
 try{const k='tsiSO_autoreload',o=JSON.parse(sessionStorage.getItem(k)||'{}');
  if(o.v===v&&Date.now()-o.at<600000)return false;
  sessionStorage.setItem(k,JSON.stringify({v,at:Date.now()}));return true}catch(e){return false}
}
function paintUpdateBanner(latest){
 let b=$('#updBanner');
 if(!latest){if(b)b.remove();return}
 if(!b){b=document.createElement('div');b.id='updBanner';b.className='upd-banner';b.setAttribute('role','alert');document.body.appendChild(b)}
 b.innerHTML=`<span>⟳ Versi aplikasi baru tersedia (<b>${escapeHTML(latest)}</b>). Perangkat ini masih <b>${escapeHTML(APP_VERSION)}</b>. Simpan pekerjaan, lalu muat ulang.</span><button class="btn primary sm" data-act="app-update">Muat ulang sekarang</button>`;
}
ACT['app-update']=async()=>hardReload(state.latestVersion);
async function checkVersion(allowAutoReload){
 const latest=await fetchLatestVersion();
 if(latest)state.latestVersion=latest;
 const outdated=!!latest&&latest!==APP_VERSION;
 paintUpdateBanner(outdated?latest:'');
 if(outdated&&allowAutoReload&&SAFE_RELOAD_PAGES.has(state.page)&&!isTypingAny()&&!upRows.length&&!modalOpen()&&autoReloadAllowed(latest)){hardReload(latest);return true}
 return outdated;
}
async function pingVersion(){
 if(!state.me)return;
 try{await sb.rpc('tsi_so_client_ping',{p_client:clientId(),p_version:APP_VERSION,p_page:state.page||'',p_ua:String(navigator.userAgent||'').slice(0,300),p_latest:state.latestVersion||''})}catch(e){}
}
async function v50Tick(){
 if(document.visibilityState!=='visible'||!state.me)return;
 v50Ticks++;
 if(v50Ticks%5===0){await checkVersion(false);pingVersion()}
 if(!serverSibuk()&&canAutoRefresh()&&Date.now()-state.freshAt>=300000)await silently(refreshAll);
}
function onBecameVisible(){
 if(!state.me||document.visibilityState!=='visible')return;
 if(Date.now()-v50LastVisible<15000)return;v50LastVisible=Date.now();
 checkVersion(true).then(reloading=>{if(reloading===true&&state.latestVersion!==APP_VERSION)return;pingVersion();
  if(!serverSibuk()&&canAutoRefresh()&&Date.now()-state.freshAt>90000)silently(refreshAll)});
}
document.addEventListener('visibilitychange',onBecameVisible);
window.addEventListener('focus',onBecameVisible);
window.addEventListener('online',()=>{v50LastVisible=0;onBecameVisible()});
function startV50(){
 if(v50Started)return;v50Started=true;v50LastVisible=Date.now();
 checkVersion(true).finally(pingVersion);
 // v57: perapian otomatis (server membatasi paling sering tiap 6 jam)
 setTimeout(()=>{if(state.me)sb.rpc('tsi_so_auto_tick').then(()=>{},()=>{})},8000+Math.random()*20000);
 v50Timer=setInterval(v50Tick,60000);
}
function stopV50(){clearInterval(v50Timer);v50Timer=null;v50Started=false}
const sql050Missing=e=>/schema cache|could not find the function|does not exist/i.test(e?.message||'');

/* ---------- Link Drive di daftar SO ---------- */
async function driveLinks(store,from,to){
 if(v57Links&&(from||to)){try{return (await rpc('drive_links_window',{p_store:store||null,p_from:from||null,p_to:to||null}))||{}}catch(e){if(g51Missing(e))v57Links=false}}
 try{return (await rpc('drive_links',{p_store:store||null}))||{}}catch(e){return {}}
}
const safeDriveUrl=u=>/^https:\/\/(drive|docs)\.google\.com\//.test(String(u||''))?String(u):'';
function driveBadge(l,r){
 const u=safeDriveUrl(l?.url);if(!u)return '';
 return `<a class="drive-link" href="${escapeHTML(u)}" target="_blank" rel="noopener noreferrer" title="${escapeHTML((l.path||'')+(r?.archived?' · detail hanya ada di Drive':''))}">☁ Drive</a>`;
}

/* ---------- Ringkasan SO (Store, SO yang detailnya sudah di Drive) ---------- */
function openSummary(id,from){state.sum={cycle:id,from:from&&from!=='summary'?from:'schedule'};state.page='summary';return render()}
ACT['so-sum']=el=>openSummary(el.dataset.id,el.dataset.from||state.page);
ACT['sum-back']=async()=>{const f=state.sum?.from;state.page=f&&PAGE[f]&&f!=='summary'?f:'schedule';await render()};
async function showSummary(){
 const live=viewTicket();
 const id=state.sum?.cycle;if(!id){state.page='schedule';return showSchedule()}
 let d;
 try{d=await rpc('cycle_summary',{p_cycle:id})}
 catch(e){if(sql050Missing(e))throw Error('Ringkasan SO membutuhkan SQL 050. Minta Admin menjalankan supabase/migrations/202612160050_sinkron_versi_drive.sql.');throw e}
 const s=d.summary||{},done=(Number(s.tally)||0)+(Number(s.variance)||0),acc=done?(Number(s.tally)||0)/done:null,mgr=d.role!=='store';
 const mini=(cls,l,val,sub)=>`<div class="mini ${cls}"><small>${l}</small><b>${val}</b><span>${sub||''}</span></div>`;
 const url=safeDriveUrl(d.drive_url);
 const driveCard=url
  ?`<div class="card drive-card"><div class="card-head"><div><h3>☁ Detail item di Google Drive</h3><p class="muted small">${escapeHTML(d.drive_path||'')}${d.drive_rows?` · ${n(d.drive_rows)} baris`:''} · diupload ${fmtDT(d.drive_uploaded_at)}</p></div>
     <a class="btn primary" href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">Buka detail di Drive ↗</a></div>
     ${d.archived?'<div class="note info">Detail sudah dibersihkan dari tabel aktif agar aplikasi tetap ringan. Angka di atas adalah ringkasan yang disimpan permanen; file lengkap ada di Drive.</div>':'<div class="note info">File Drive sudah terverifikasi. Detail dibersihkan otomatis pada jadwal berikutnya (tiap 1 jam), atau 3 hari setelah dikembalikan Admin.</div>'}</div>`
  :d.archived?`<div class="note info">Detail item SO ini sudah dipindah dari tabel aktif dan belum punya salinan di Drive. Bila arsip Google Drive aktif, salinannya dibuat otomatis dari arsip ringkas. SO yang dibersihkan manual sebelum v55 hanya punya file CSV dari export waktu itu.</div>`
  :mgr?'':`<div class="note info">Ringkasan ini diambil langsung dari server. Detail per item dapat dilihat SPV/Admin di menu Validasi.</div>`;
 live();$('#content').innerHTML=`<div class="crumb"><button class="btn ghost" data-act="sum-back">← Kembali</button><span class="muted small">${escapeHTML(d.store_name||labelStore(d.store_code))}</span></div>
 <div class="card"><div class="card-head"><div><h3 class="mono">${escapeHTML(d.no||'SO')}</h3><p class="muted small">${d.so_type==='PARTIAL'?'PARTIAL':'GRAND'} · ${fmtDate(d.planned_date||(d.started_at||'').slice(0,10))} · ${escapeHTML(d.store_name||'')}</p></div>
  <div class="row">${chip(d.status)}${d.archived?chip('APPROVED','Detail di arsip'):''}</div></div>
  <div class="sum-meta small muted">Mulai ${fmtDT(d.started_at)} · Submit ${fmtDT(d.submitted_at)} · Approve ${fmtDT(d.approved_at)}${d.approved_by?` oleh ${escapeHTML(d.approved_by)}`:''}</div></div>
 <div class="mini-row">${mini('','Total Item',n(s.total_skus),'item dalam SO')}${mini('g','Tally',n(s.tally),'sesuai sistem')}${mini('o','Selisih',n(s.variance),'item selisih')}${mini('g',L_SKU,PA(acc),`<span class="acc-sub">${subSku(Number(s.tally)||0,done)}</span>`)}${mini('g',L_QTY,accQHTML(id),accSHTML(id))}${!d.archived&&Number(s.incomplete)?mini('a','Belum Lengkap',n(s.incomplete),'posisi belum lengkap'):''}</div>
 ${mgr?`<div class="mini-row">${mini('','Qty Sistem',n(s.sys_qty),'saat SO')}${mini('o','|Selisih| Qty',n(s.abs_qty_diff),'net '+signed(s.net_qty_diff))}</div>`:''}
 <div id="acc69"></div><div id="hppBox"></div>${driveCard}
 <div id="arcBox"></div>
 ${mgr&&!d.archived&&['SUBMITTED','APPROVED'].includes(d.status)?`<div class="row">${btn('Buka detail Validasi','val-open','outline',{id:d.cycle_id,store:d.store_code})}</div>`:''}`;
 accFill([id]);if(!d.archived)hppSO(id);
 if(d.status==='APPROVED'){state.arc={cycle:id,filter:'VARIANCE',search:'',offset:0,variance:Number(s.variance)||0};await loadArchiveItems()}
}

/* ---------- v55: daftar item & BA dari arsip ringkas (SO yang sudah dibersihkan) ---------- */
async function loadArchiveItems(){
 const a=state.arc,box=$('#arcBox');if(!a||!box)return;
 let d;
 try{d=await rpc('archive_items',{p_cycle:a.cycle,p_search:a.search,p_filter:a.filter,p_offset:a.offset,p_limit:50})}
 catch(e){if(rpcMissing(e,'archive_items'))return;throw e}
 if(state.arc!==a||!box.isConnected)return;
 a.total=d.total;
 const store=state.me.role==='store',ba=d.ba;
 const baCard=store||(!ba&&!(d.can_ba&&a.variance))?'':`<div class="card"><div class="card-head"><div><h3>Berita Acara</h3><p class="muted small">${ba?`<b class="mono">${escapeHTML(ba.ba_no)}</b> · ${ba.cleaned?'isi BA sudah dibersihkan, lihat file di Drive':ba.adj_at?'sudah di-adjust oleh '+escapeHTML(ba.adj_name||''):ba.mgr_at?'disetujui '+escapeHTML(ba.mgr_name||'')+', siap di-adjust':ba.spv_at?'menunggu Manager':'menunggu tanda tangan SPV'}`:'Belum dibuat. BA tetap bisa dibuat walaupun detail SO sudah dibersihkan.'}</p></div>
   <div class="row">${ba?(ba.cleaned?'':btn('Buka BA','arc-ba','primary',{id:ba.id})):btn('Buat BA','ba-create','primary',{id:a.cycle})}</div></div></div>`;
 box.innerHTML=`${baCard}<div class="card"><div class="card-head"><div><h3>Riwayat item</h3><p class="muted small">${d.available?'Dibuka dari arsip hanya saat halaman ini dibuka, jadi tidak membebani menu lain.':'SO ini dibersihkan sebelum versi 055. Daftar item hanya ada di file Drive/CSV.'}</p></div>
   ${d.can_restore?btn('Kembalikan detail','arc-restore','outline',{id:a.cycle}):''}</div>
  ${d.available?`<div class="toolbar"><div class="seg"><button class="${a.filter==='VARIANCE'?'on':''}" data-act="arc-filter" data-v="VARIANCE">Selisih</button><button class="${a.filter==='ALL'?'on':''}" data-act="arc-filter" data-v="ALL">Semua item</button></div>
   <input id="arcSearch" class="input grow" placeholder="Cari nama item" maxlength="120" value="${escapeHTML(a.search)}"/>${btn('Cari','arc-find','outline')}</div>
  <div class="tablewrap"><table><thead><tr><th>Item</th>${store?'':'<th class="num">Sistem</th>'}${POS.map(([,l])=>`<th class="num">${l}</th>`).join('')}<th class="num">Aktual</th>${store?'':'<th class="num">Selisih</th>'}<th>Status</th><th>Alasan</th></tr></thead><tbody>
  ${d.items.map(x=>`<tr><td>${escapeHTML(x.name)}<br><small class="muted">${escapeHTML(x.category||'')}${x.team?' · '+escapeHTML(x.team):''}</small></td>${store?'':`<td class="num">${trackNum(x.system)}</td>`}${POS.map(([k])=>`<td class="num">${trackNum(x[k])}</td>`).join('')}<td class="num"><b>${trackNum(x.actual)}</b></td>${store?'':`<td class="num">${signed(x.diff)}</td>`}<td>${chip(x.status)}</td><td class="small">${escapeHTML(x.reason||'—')}</td></tr>`).join('')||`<tr><td colspan="10" class="empty">${a.filter==='VARIANCE'&&!a.search?'Tidak ada item selisih.':'Tidak ada item.'}</td></tr>`}</tbody></table></div>
  <div class="pager"><span class="small muted">${n(d.total?a.offset+1:0)}–${n(Math.min(a.offset+50,d.total))} dari ${n(d.total)} item</span><div class="row">${btn('← Sebelumnya','arc-prev','outline')}${btn('Berikutnya →','arc-next','outline')}</div></div>`:''}</div>`;
}
ACT['arc-filter']=async el=>{const a=state.arc;a.filter=el.dataset.v;a.search=$('#arcSearch')?.value.trim()||'';a.offset=0;await loadArchiveItems()};
ACT['arc-find']=async()=>{const a=state.arc;a.search=$('#arcSearch').value.trim();a.offset=0;await loadArchiveItems()};
ACT['arc-prev']=async()=>{const a=state.arc;if(!a.offset)return;a.offset=Math.max(0,a.offset-50);await loadArchiveItems()};
ACT['arc-next']=async()=>{const a=state.arc;if(a.offset+50>=(a.total||0))return;a.offset+=50;await loadArchiveItems()};
ACT['arc-ba']=async el=>{baState().open=el.dataset.id;state.page='ba';await render()};
ACT['arc-restore']=async el=>{
 if(!confirm('Kembalikan detail SO ini ke tabel aktif?\n\nGunakan hanya bila perlu Revalidasi. Detail dibersihkan lagi otomatis setelah 3 hari.'))return;
 const o=await rpc('archive_restore',{p_cycle:el.dataset.id});toast(`${n(o.rows)} baris detail dikembalikan.`);await render();
};
const trackArcArgs=t=>({p_store:t.store||'',p_search:t.search,p_category:t.category,p_color:t.color,p_start:t.from||null,p_end:t.to||null,p_month:t.month?Number(t.month):null,p_year:t.year?Number(t.year):null,p_offset:t.arcOffset||0,p_limit:50});
async function loadTrackArchive(){
 const t=state.tracking,box=$('#trackArc');if(!box)return;
 let d;
 try{d=await rpc('archive_track',trackArcArgs(t))}
 catch(e){if(rpcMissing(e,'archive_track'))throw Error('Jalankan SQL 055 sebelum membuka tracking dari arsip.');throw e}
 if(!box.isConnected)return;
 const store=state.me.role==='store',o=t.arcOffset||0;t.arcTotal=d.total;
 box.innerHTML=`<div class="tablewrap"><table><thead><tr><th>Tanggal</th><th>Toko</th><th>Item</th>${store?'':'<th class="num">Sistem</th>'}<th class="num">Aktual</th>${store?'':'<th class="num">Selisih</th>'}<th>Status</th><th>Petugas</th><th>Alasan</th><th>SO</th></tr></thead><tbody>
  ${d.items.map(x=>`<tr><td>${fmtDate(x.so_date)}</td><td>${escapeHTML(x.store_name)}</td><td>${escapeHTML(x.name)}<br><small class="muted">${escapeHTML(x.category||'')}</small></td>${store?'':`<td class="num">${trackNum(x.system)}</td>`}<td class="num"><b>${trackNum(x.actual)}</b></td>${store?'':`<td class="num">${signed(x.diff)}</td>`}<td>${chip(x.status)}</td><td class="small">${escapeHTML(x.actor||'—')}<br><span class="muted">Approve: ${escapeHTML(x.approved_by||'—')}</span></td><td class="small">${escapeHTML(x.reason||'—')}</td><td>${btn(x.reference,'so-sum','ghost sm',{id:x.cycle_id,from:'tracking'})}</td></tr>`).join('')||'<tr><td colspan="10" class="empty">Tidak ada item di arsip pada filter ini.</td></tr>'}</tbody></table></div>
  <div class="pager"><span class="small muted">${n(d.total?o+1:0)}–${n(Math.min(o+50,d.total))} dari ${n(d.total)} item</span><div class="row">${btn('← Sebelumnya','trackarc-prev','outline')}${btn('Berikutnya →','trackarc-next','outline')}</div></div>`;
}
ACT['trackarc-open']=async()=>{state.tracking.arcOffset=0;await loadTrackArchive()};
ACT['trackarc-prev']=async()=>{const t=state.tracking;if(!t.arcOffset)return;t.arcOffset=Math.max(0,t.arcOffset-50);await loadTrackArchive()};
ACT['trackarc-next']=async()=>{const t=state.tracking;if((t.arcOffset||0)+50>=(t.arcTotal||0))return;t.arcOffset=(t.arcOffset||0)+50;await loadTrackArchive()};

/* ---------- Menu Versi Aplikasi ---------- */
function uaLabel(ua){
 ua=String(ua||'');
 const os=/Android/i.test(ua)?'Android':/iPhone|iPad|iPod/i.test(ua)?'iPhone/iPad':/Windows/i.test(ua)?'Windows':/Mac OS X|Macintosh/i.test(ua)?'Mac':/Linux/i.test(ua)?'Linux':'Lainnya';
 const br=/Edg\//.test(ua)?'Edge':/OPR\/|Opera/.test(ua)?'Opera':/SamsungBrowser/.test(ua)?'Samsung Internet':/Chrome\//.test(ua)?'Chrome':/Firefox\//.test(ua)?'Firefox':/Safari\//.test(ua)?'Safari':'Browser';
 return `${os} · ${br}`;
}
const agoText=t=>{if(!t)return '—';const m=Math.max(0,Math.round((Date.now()-new Date(t).getTime())/60000));if(m<1)return 'baru saja';if(m<60)return m+' mnt lalu';const h=Math.round(m/60);if(h<48)return h+' jam lalu';return Math.round(h/24)+' hari lalu'};
state.ver={filter:'ALL'};
async function showVersions(){
 const live=viewTicket();
 let d;
 try{d=await rpc('client_versions')}
 catch(e){if(sql050Missing(e))throw Error('Menu Versi Aplikasi membutuhkan SQL 050. Jalankan supabase/migrations/202612160050_sinkron_versi_drive.sql di Supabase.');throw e}
 const latest=state.latestVersion||(await fetchLatestVersion())||APP_VERSION;state.latestVersion=latest;
 const DAY=86400000,now=Date.now(),recent=x=>now-new Date(x.last_seen).getTime()<7*DAY;
 const clients=d.clients||[];
 const groups=(d.stores||[]).map(st=>{
  const dev=clients.filter(c=>c.role==='store'&&c.store_code===st.code);
  const act=dev.filter(recent);
  const old=act.filter(c=>c.version!==latest);
  const last=dev.slice().sort((a,b)=>String(b.last_seen).localeCompare(String(a.last_seen)))[0];
  const status=!dev.length?'BELUM':!act.length?'TIDAK_AKTIF':old.length?'LAMA':'OK';
  return {st,dev,act,old,last,status};
 });
 const office=clients.filter(c=>c.role!=='store');
 const cnt=k=>groups.filter(g=>g.status===k).length;
 const LBL={OK:['green','Terbaru'],LAMA:['red','Perlu update'],BELUM:['gray','Belum lapor'],TIDAK_AKTIF:['orange','Tidak aktif 7 hari']};
 const f=state.ver.filter;
 const shown=groups.filter(g=>f==='ALL'||g.status===f);
 const verChip=v=>v===latest?`<span class="chip green"><i></i>${escapeHTML(v)}</span>`:`<span class="chip red"><i></i>${escapeHTML(v||'—')}</span>`;
 const devRows=list=>list.map(c=>`<tr><td>${escapeHTML(c.name||c.email||'-')}<br><small class="muted">${escapeHTML(c.email||'')}</small></td><td>${escapeHTML(uaLabel(c.user_agent))}</td><td>${verChip(c.version)}</td><td>${fmtDT(c.last_seen)}<br><small class="muted">${agoText(c.last_seen)}</small></td><td>${escapeHTML(PAGE[c.page]?.[0]||c.page||'-')}</td><td><small class="muted">${fmtDT(c.version_since)}</small></td></tr>`).join('');
 const devTable=list=>`<div class="tablewrap"><table><thead><tr><th>User</th><th>Perangkat</th><th>Versi</th><th>Terakhir aktif</th><th>Halaman</th><th>Versi sejak</th></tr></thead><tbody>${devRows(list)}</tbody></table></div>`;
 live();$('#content').innerHTML=`<div class="db-grid">
   <div class="db-tile"><small>Versi terbaru (server)</small><b class="mono ver-latest">${escapeHTML(latest)}</b><span>dari version.json saat deploy</span></div>
   <div class="db-tile"><small>Toko sudah versi terbaru</small><b>${n(cnt('OK'))} / ${n(groups.length)}</b><span>semua perangkat aktif 7 hari</span></div>
   <div class="db-tile"><small>Toko perlu update</small><b>${n(cnt('LAMA'))}</b><span>ada perangkat versi lama</span></div>
   <div class="db-tile"><small>Belum lapor</small><b>${n(cnt('BELUM'))}</b><span>belum membuka versi ≥ v50</span></div>
 </div>
 <div class="note info">Setiap perangkat melapor versi saat login, tiap 5 menit, dan saat aplikasi dibuka kembali. Versi lama (sebelum v50) <b>tidak bisa melapor</b>, jadi toko berstatus <b>Belum lapor</b> hampir pasti masih memakai versi lama: minta toko tutup-buka aplikasi atau tekan Refresh browser (Ctrl+F5). Mulai v50 aplikasi memuat ulang sendiri bila ada versi baru.</div>
 <div class="card">
  <div class="card-head"><div><h3>Versi per toko</h3><p class="muted small">Klik baris untuk melihat perangkat.</p></div>
   <div class="seg">${[['ALL','Semua'],['LAMA','Perlu update'],['BELUM','Belum lapor'],['TIDAK_AKTIF','Tidak aktif'],['OK','Terbaru']].map(([k,l])=>`<button class="${f===k?'on':''}" data-act="ver-filter" data-v="${k}">${l}${k==='ALL'?'':` (${n(cnt(k))})`}</button>`).join('')}</div></div>
  ${shown.length?shown.map(g=>`<details class="store-folder ver-store"><summary><span class="sf-name">${escapeHTML(g.st.name)}</span>
    <span class="sf-meta"><span class="chip ${LBL[g.status][0]}"><i></i>${LBL[g.status][1]}</span> · ${g.last?`versi terakhir ${escapeHTML(g.last.version)} · ${agoText(g.last.last_seen)}`:'belum ada data'} · ${n(g.act.length)} perangkat aktif${g.old.length?` · <b class="txt-red">${n(g.old.length)} versi lama</b>`:''}</span></summary>
    ${g.dev.length?devTable(g.dev):'<div class="empty small">Belum ada perangkat toko ini yang membuka aplikasi versi ≥ v50.</div>'}</details>`).join(''):'<div class="empty">Tidak ada toko pada filter ini.</div>'}
 </div>
 ${office.length?`<details class="card store-folder"><summary><span class="sf-name">Kantor (Admin/SPV)</span><span class="sf-meta">${n(office.length)} perangkat</span></summary>${devTable(office)}</details>`:''}`;
}
ACT['ver-filter']=async el=>{state.ver.filter=el.dataset.v||'ALL';await showVersions()};

/* ---------- Menu Arsip Google Drive ---------- */
state.drv={token:''};
async function showDrive(){
 const live=viewTicket();
 let d;const lain=Promise.all([rpc('archive_stats').catch(()=>null),rpc('auto_status').catch(()=>null)]);
 try{d=await rpc('drive_status')}
 catch(e){if(sql050Missing(e))throw Error('Menu Arsip Google Drive membutuhkan SQL 050. Jalankan supabase/migrations/202612160050_sinkron_versi_drive.sql di Supabase.');throw e}
 const c=d.counts||{},adm=!!d.is_admin;
 const [ar,auto]=await lain;state.online=true;
 const folderUrl=`https://drive.google.com/drive/folders/${encodeURIComponent(d.root_folder_id||'')}`;
 const stale=d.enabled&&(!d.last_run_at||Date.now()-new Date(d.last_run_at).getTime()>3*3600000);
 const WHY={MENUNGGU_BA:'Ada selisih dan BA belum dibuat. Detail dihapus setelah BA selesai, diexport & dibersihkan.',MENUNGGU_BA_DIBERSIHKAN:'BA belum diexport & dibersihkan. Detail dihapus otomatis setelahnya.',DITAHAN_ADMIN:'Detail dikembalikan Admin. Dibersihkan lagi otomatis setelah 3 hari.',ADMIN_TOKEN_TIDAK_AKTIF:'Admin pembuat token sudah tidak aktif. Buat token baru.'};
 const msg=m=>WHY[m]||String(m||'').replace(/^ARSIP_DITOLAK: /,'Ditolak aturan pembersihan: ');
 const EV={UPLOAD_TERVERIFIKASI:'green',DETAIL_DIHAPUS:'green',BELUM_DIBERSIHKAN:'orange',VERIFIKASI_GAGAL:'red',ERROR:'red',RUN:'blue',ANTRI_ULANG:'blue',DETAIL_DIKEMBALIKAN:'blue',PERAPIAN_OTOMATIS:'green'};
 live();$('#content').innerHTML=`<div class="db-grid">
   <div class="db-tile"><small>SO sudah di Drive</small><b>${n(c.uploaded)}</b><span>terverifikasi jumlah baris + MD5</span></div>
   <div class="db-tile"><small>Detail sudah dihapus</small><b>${n(c.cleaned_drive)}</b><span>ringkasan tetap tampil + link Drive</span></div>
   <div class="db-tile"><small>Di Drive, belum dibersihkan</small><b>${n(c.uploaded_not_cleaned)}</b><span>${ar?.ready?'dibersihkan otomatis tiap 1 jam':'menunggu BA / syarat lain'}</span></div>
   <div class="db-tile"><small>APPROVED belum diupload</small><b>${n(c.approved_not_uploaded)}</b><span>akan diproses otomatis</span></div>
 </div>
 ${ar?`<div class="note ${ar.ready?'success':'warning'}">${ar.ready?`Pembersihan otomatis setelah backup <b>aktif</b>. Tabel aktif: <b>${n(ar.active_lines)}</b> baris (${bytes(ar.lines_bytes)}). Arsip ringkas: <b>${n(ar.pack_cycles)}</b> SO, ${n(ar.pack_lines)} item (${bytes(ar.pack_bytes)}).`:`Pembersihan otomatis untuk SO berselisih <b>belum aktif</b>: ${escapeHTML(ar.patch||'jalankan SQL 055')}`}</div>`:'<div class="note warning">SQL 055 belum dijalankan. SO yang punya selisih masih menunggu BA diexport &amp; dibersihkan.</div>'}
 ${auto?`<div class="note info"><b>Perapian otomatis</b> (detail aktif paling lama 30 hari, tetap jalan walau Drive macet): terakhir ${auto.last_run_at?fmtDT(auto.last_run_at):'belum pernah'}${auto.last_note?` · ${escapeHTML(auto.last_note)}`:''}</div>`:'<div class="note warning">SQL 057 belum dijalankan. Aplikasi masih mengambil seluruh riwayat SO.</div>'}
 <div class="card"><div class="card-head"><div><h3>Status</h3><p class="muted small">Struktur folder: <b>Tahun / Bulan / Toko</b> / file CSV per SO, contoh <span class="mono">2026 / 12 - Desember / Tigalapankaos Toraja (TPK-TRJ) / SO-P-TPK-TRJ-011226-001.csv</span></p></div>
   <div class="row">${d.enabled?chip('APPROVED','Aktif'):chip('BELUM','Nonaktif')}<a class="btn outline" href="${escapeHTML(folderUrl)}" target="_blank" rel="noopener noreferrer">Buka folder Drive ↗</a></div></div>
  <div class="drv-grid small"><div><span class="muted">Token Apps Script</span><b>${d.has_token?'Sudah dibuat'+(d.token_admin?' · '+escapeHTML(d.token_admin):''):'Belum dibuat'}</b></div>
   <div><span class="muted">Terakhir dijalankan</span><b>${fmtDT(d.last_run_at)}</b></div>
   <div><span class="muted">Catatan run terakhir</span><b>${escapeHTML(d.last_run_note||'—')}</b></div>
   <div><span class="muted">Hapus detail otomatis</span><b>${d.auto_clean?'Ya, setelah verifikasi':'Tidak (hanya upload)'}</b></div></div>
  ${stale?'<div class="note warning">Apps Script belum berjalan dalam 3 jam terakhir. Periksa trigger di script.google.com (lihat langkah pemasangan).</div>':''}
 </div>
 ${adm?`<div class="card"><div class="card-head"><div><h3>Pengaturan</h3><p class="muted small">Hanya Admin.</p></div></div>
  <div class="drv-form">
   <label>ID folder Drive<input id="drvFolder" class="input" value="${escapeHTML(d.root_folder_id||'')}" maxlength="100"/></label>
   <label>Jeda setelah Approve (hari)<input id="drvAge" class="input" type="number" min="0" max="60" value="${n(d.min_age_days)}"/></label>
   <label class="chk"><input id="drvEnabled" type="checkbox" ${d.enabled?'checked':''}/> Aktifkan arsip otomatis</label>
   <label class="chk"><input id="drvClean" type="checkbox" ${d.auto_clean?'checked':''}/> Hapus detail dari database setelah upload terverifikasi</label>
  </div>
  <div class="row">${btn('Simpan pengaturan','drive-save','primary')}${btn(d.has_token?'Buat token baru (token lama tidak berlaku)':'Buat token Apps Script','drive-token','outline')}</div>
  ${state.drv.token?`<div class="note warning drv-token"><div><b>Token baru — salin sekarang, hanya ditampilkan sekali.</b> Tempel ke Script Properties <span class="mono">SO_TOKEN</span>.</div><code id="drvTok">${escapeHTML(state.drv.token)}</code>${btn('Salin token','drive-copy','dark sm')}</div>`:''}
 </div>
 <details class="card store-folder"><summary><span class="sf-name">Cara memasang Apps Script (sekali saja)</span></summary>
  <ol class="drv-steps">
   <li>Buka <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener noreferrer">script.google.com</a> memakai akun Google yang memiliki folder Drive di atas → proyek baru, beri nama <b>SO Tigalapan Arsip</b>.</li>
   <li>Hapus isi <span class="mono">Code.gs</span>, tempel isi file <span class="mono">apps-script/Code.gs</span> dari paket update, simpan.</li>
   <li>Project Settings → Script properties → tambah: <span class="mono">SUPABASE_URL</span> = <code>${escapeHTML(SUPABASE_URL)}</code>, <span class="mono">SUPABASE_KEY</span> = publishable key di <span class="mono">site/config.js</span>, <span class="mono">SO_TOKEN</span> = token dari tombol di atas.</li>
   <li>Pilih fungsi <b>setup</b> → Run → izinkan akses Drive. Ini membuat jadwal otomatis tiap 1 jam.</li>
   <li>Pilih fungsi <b>runArchive</b> → Run untuk uji pertama, lalu Refresh halaman ini dan cek Log.</li>
  </ol></details>`:''}
 <div class="note info"><b>Pengaman:</b> detail SO hanya dihapus bila (1) file CSV berhasil dibuat di Drive, (2) file dibaca ulang dari Drive dan jumlah baris + MD5 isinya sama persis dengan database, dan (3) arsip ringkas berhasil disimpan. SO berselisih tidak perlu menunggu BA: BA tetap bisa dibuat, ditandatangani, dan diunduh setelahnya. Jika verifikasi gagal, data tidak disentuh dan dicoba lagi pada jadwal berikutnya. Ringkasan (total item, tally, selisih, qty, nilai) tetap tersimpan dan tampil di aplikasi bersama link file Drive. Jangan menghapus file di Drive: file itu adalah backup resmi, dan untuk SO yang dibersihkan sebelum versi 055 menjadi satu-satunya salinan detail.</div>
 <div class="card"><div class="card-head"><div><h3>Log 60 aktivitas terakhir</h3></div></div>
  ${(d.logs||[]).length?`<div class="tablewrap"><table><thead><tr><th>Waktu</th><th>Toko</th><th>SO</th><th>Event</th><th>Pesan</th></tr></thead><tbody>${d.logs.map(x=>`<tr><td>${fmtDT(x.at)}</td><td>${escapeHTML(x.store_name||x.store_code||'-')}</td><td class="mono">${escapeHTML(x.no||'-')}</td><td><span class="chip ${EV[x.event]||'gray'}"><i></i>${escapeHTML(x.event)}</span></td><td class="small">${escapeHTML(msg(x.message))}</td></tr>`).join('')}</tbody></table></div>`:'<div class="empty small">Belum ada aktivitas. Setelah Apps Script dipasang, log muncul di sini.</div>'}
 </div>`;
}
const drvForm=()=>({p_root_folder:($('#drvFolder')?.value||'').trim(),p_enabled:!!$('#drvEnabled')?.checked,p_auto_clean:!!$('#drvClean')?.checked,p_min_age_days:Math.max(0,Math.min(60,parseInt($('#drvAge')?.value||'1',10)||0))});
ACT['drive-save']=async()=>{await rpc('drive_setup',{...drvForm(),p_new_token:false});toast('Pengaturan Arsip Drive disimpan.');await showDrive()};
ACT['drive-token']=async()=>{
 if(!confirm('Buat token baru untuk Apps Script?\n\nToken lama langsung tidak berlaku: perbarui SO_TOKEN di Script Properties setelah ini.'))return;
 const out=await rpc('drive_setup',{...drvForm(),p_new_token:true});state.drv.token=out?.token||'';await showDrive();
};
ACT['drive-copy']=async()=>{try{await navigator.clipboard.writeText(state.drv.token);toast('Token disalin.')}catch(e){toast('Salin manual: pilih teks token lalu Ctrl+C.',true)}};

/* ---------- v54: Edit mapping toko & PIC, akun tanpa toko, Kosongkan Inventory ---------- */
let g54Available=true,g54Issues=null;
async function g54Rpc(name,args){
 if(!g54Available)return null;
 try{const r=await rpc(name,args);if(name==='access_issues')g54Issues=r||[];return r}
 catch(ex){if(rpcMissing(ex,name)){g54Available=false;g54Issues=null;return null}throw ex}
}
// spv_mapping bisa berisi beberapa baris per toko (lebih dari satu SPV) → satukan per toko
function g54GroupMapping(rows){
 const by=new Map();
 for(const x of rows){
  let g=by.get(x.code);
  if(!g){g={...x,spv_users:[]};by.set(x.code,g)}
  if(x.spv_user&&!g.spv_users.includes(x.spv_user))g.spv_users.push(x.spv_user);
 }
 return [...by.values()];
}
const g54UserName=id=>{const u=(state.g54?.users||[]).find(x=>x.id===id);return u?(u.name||u.email):'(akun tidak aktif)'};
const g54StoreName=code=>{const s=(state.g54?.storeList||[]).find(x=>x.code===code)||state.stores.find(x=>x.code===code);return s?s.name:code};
function g54StoreCell(x){
 if(x.role!=='store')return '<span class="muted">—</span>';
 const st=(state.g54?.storeList||state.stores).find(s=>s.code===x.store_code);
 const bad=!st||st.active===false;
 return `${escapeHTML(st?st.name:x.store_code||'—')}<br><small class="mono muted">${escapeHTML(x.store_code||'')}</small>${bad?'<br><small style="color:#b91c1c;font-weight:700">⚠ toko tidak aktif/tidak ada</small>':''}`;
}
function g54SpvCell(x){
 if(x.role!=='spv')return '<span class="muted">—</span>';
 const list=(x.spv_stores||[]);
 return list.length?escapeHTML(list.map(g54StoreName).join(', ')):'<small style="color:#b91c1c;font-weight:700">⚠ belum ada toko</small>';
}
function g54SpvMapCell(x,spvs){
 const names=x.spv_users.map(g54UserName);
 return `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;min-width:240px"><span class="small">${names.length?escapeHTML(names.join(', ')):'<span class="muted">— Belum ada SPV —</span>'}</span>${btn('Atur SPV','g54-store-spv','outline sm',{store:x.code,name:x.name,cur:x.spv_users.join(',')})}</div>`;
}
function g54IssuesHTML(){
 if(!g54Available)return `<div class="card"><div class="note warning">Jalankan SQL 054 (202612210054_mapping_akses_hapus_inventory.sql) agar toko/role akun bisa diubah, SPV bisa banyak toko, dan inventory bisa dikosongkan.</div></div>`;
 const list=g54Issues||[];
 if(!list.length)return `<div class="card"><div class="card-head"><h3>Cek Akses Toko</h3><span class="chip green"><i></i>Semua akun aktif punya toko</span></div></div>`;
 return `<div class="card"><div class="card-head"><h3>⚠ Akun yang tidak melihat toko</h3><span class="muted small">${n(list.length)} akun</span></div>
  <p class="small muted">Akun berikut tidak akan melihat toko apa pun setelah login. Klik <b>Atur toko</b> untuk memperbaiki. Setelah disimpan, pengguna cukup menekan Refresh atau login ulang.</p>
  <div class="tablewrap"><table><thead><tr><th>Akun</th><th>Role</th><th>Masalah</th><th>Aksi</th></tr></thead><tbody>${list.map(x=>`<tr><td><b>${escapeHTML(x.name)}</b><br><small class="mono muted">${escapeHTML(x.email)}</small></td><td>${chip(String(x.role).toUpperCase(),String(x.role).toUpperCase())}</td><td>${escapeHTML(x.reason||'')}${x.store_code?` <small class="mono muted">(${escapeHTML(x.store_code)})</small>`:''}</td><td>${btn('Atur toko','g54-access','primary sm',{id:x.id})}</td></tr>`).join('')}</tbody></table></div></div>`;
}
function g54ActiveStores(){return (state.g54?.storeList||state.stores).filter(s=>s.active!==false)}
function g54Modal(id,title,sub,body,saveLabel){
 $('#'+id)?.remove();
 const ov=document.createElement('div');ov.id=id;ov.className='modal-bg';
 ov.innerHTML=`<div class="modal" style="max-width:560px">
  <div class="modal-head"><div><h3>${title}</h3><p>${sub}</p></div><button class="btn ghost" data-act="g54-close" data-id="${id}" aria-label="Tutup">✕</button></div>
  <div style="display:grid;gap:10px;padding:4px 2px;max-height:60vh;overflow:auto">${body}</div>
  <div class="modal-foot"><button class="btn outline" data-act="g54-close" data-id="${id}">Batal</button><button class="btn primary" id="${id}Save">${saveLabel}</button></div></div>`;
 document.body.appendChild(ov);return ov;
}
ACT['g54-close']=async el=>{$('#'+el.dataset.id)?.remove()};
const g54Checks=(name,items,sel)=>`<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:6px">${items.map(([v,l])=>`<label class="small" style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="${name}" value="${escapeHTML(v)}" ${sel.includes(v)?'checked':''}/> ${escapeHTML(l)}</label>`).join('')||'<span class="muted small">Tidak ada pilihan.</span>'}</div>`;
ACT['g54-access']=async el=>{
 const u=(state.g54?.users||[]).find(x=>x.id===el.dataset.id);if(!u)throw Error('Akun tidak ditemukan. Muat ulang halaman.');
 const stores=g54ActiveStores();
 const body=`<label class="field"><span>Role</span><select class="input select" id="g54Role">${['store','spv','admin'].map(r=>`<option value="${r}" ${u.role===r?'selected':''}>${r.toUpperCase()}</option>`).join('')}</select></label>
  <label class="field" id="g54StoreWrap"><span>Toko (akun Store)</span><select class="input select" id="g54Store"><option value="">— Pilih toko —</option>${stores.map(s=>`<option value="${escapeHTML(s.code)}" ${s.code===u.store_code?'selected':''}>${escapeHTML(s.name)} (${escapeHTML(s.code)})</option>`).join('')}</select></label>
  <div id="g54SpvWrap"><div class="small" style="font-weight:700;margin-bottom:6px">Toko yang dipegang SPV ini</div>${g54Checks('g54spv',stores.map(s=>[s.code,s.name]),u.spv_stores||[])}</div>
  <small class="muted">Admin melihat semua toko. Store hanya satu toko. SPV bisa beberapa toko. Pengguna cukup menekan Refresh/login ulang setelah disimpan.</small>`;
 g54Modal('g54AccessModal','Ubah toko / role',`${escapeHTML(u.name||u.email)} · <span class="mono small">${escapeHTML(u.email)}</span>`,body,'Simpan akses');
 const sync=()=>{const r=$('#g54Role').value;$('#g54StoreWrap').style.display=r==='store'?'':'none';$('#g54SpvWrap').style.display=r==='spv'?'':'none'};
 $('#g54Role').onchange=sync;sync();
 $('#g54AccessModalSave').onclick=async()=>{
  const role=$('#g54Role').value,store=role==='store'?$('#g54Store').value:null;
  const spv=[...document.querySelectorAll('input[name="g54spv"]:checked')].map(x=>x.value);
  if(role==='store'&&!store)return toast('Pilih toko untuk akun Store.',true);
  if(role==='spv'&&!spv.length&&!confirm('SPV ini belum dipetakan ke toko mana pun, sehingga tidak akan melihat toko. Tetap simpan?'))return;
  const b=$('#g54AccessModalSave');b.disabled=true;
  try{await rpc('user_access_save',{p_user:u.id,p_role:role,p_store:store,p_spv_stores:role==='spv'?spv:null});
   $('#g54AccessModal')?.remove();toast('Akses akun disimpan');await reloadStores();await render()}
  catch(ex){toast(ex.message,true);b.disabled=false}
 };
};
ACT['g54-store-spv']=async el=>{
 const cur=(el.dataset.cur||'').split(',').filter(Boolean),spvs=state.g54?.spvs||[];
 const body=spvs.length?g54Checks('g54st',spvs.map(s=>[s.id,s.name||s.email]),cur):'<div class="note warning">Belum ada akun SPV aktif. Ubah role akun menjadi SPV dulu di bagian 2.</div>';
 g54Modal('g54SpvModal','Atur SPV toko',`${escapeHTML(el.dataset.name)} · <span class="mono small">${escapeHTML(el.dataset.store)}</span>`,body+'<small class="muted">Centang satu atau beberapa SPV. Kosongkan semua centang untuk melepas SPV dari toko ini.</small>','Simpan SPV');
 $('#g54SpvModalSave').onclick=async()=>{
  const ids=[...document.querySelectorAll('input[name="g54st"]:checked')].map(x=>x.value);
  const b=$('#g54SpvModalSave');b.disabled=true;
  try{await rpc('store_spv_set',{p_store:el.dataset.store,p_users:ids});$('#g54SpvModal')?.remove();toast('SPV Mapping disimpan');await render()}
  catch(ex){toast(ex.message,true);b.disabled=false}
 };
};
ACT['g54-inv-clear']=async el=>{
 const code=el.dataset.code,name=el.dataset.name||code;
 if(!code)throw Error('Pilih toko terlebih dahulu.');
 const typed=prompt(`KOSONGKAN INVENTORY ${name} (${code})?\n\n${n(el.dataset.count||0)} item inventory aktif akan dihapus agar bisa diganti file lain.\nRiwayat upload, SO, BA, dan Selisih Berulang TIDAK dihapus.\nDitolak bila toko masih punya SO COUNTING/RECOUNT/SUBMITTED.\n\nKetik kode toko ${code} untuk melanjutkan:`);
 if(typed===null)return;
 if(typed.trim().toUpperCase()!==code.toUpperCase())throw Error('Kode toko tidak sama. Inventory tidak dihapus.');
 let out;
 try{out=await rpc('inventory_clear',{p_stores:[code]})}
 catch(ex){if(rpcMissing(ex,'inventory_clear')){g54Available=false;throw Error('Jalankan SQL 054 (202612210054_mapping_akses_hapus_inventory.sql) terlebih dahulu.')}throw ex}
 toast(`Inventory ${name} dikosongkan: ${n(out.deleted)} item dihapus. Silakan upload file pengganti.`);
 invalidateReportCache();await refreshDashboard();await render();
};
