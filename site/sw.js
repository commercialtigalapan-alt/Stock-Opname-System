// v65: menyimpan FILE aplikasi (bukan data) supaya terbuka cepat dan tetap bisa dibuka saat internet putus.
// Halaman utama selalu dicek ke server dulu, jadi versi baru langsung dipakai. Data Supabase tidak disentuh.
const C='tsi-so-app-1';
const put=async(key,res)=>{
 if(!res.ok)return;
 const c=await caches.open(C),u=new URL(key,self.location.href);
 // Simpan hanya satu versi untuk setiap file.
 if(u.origin===self.location.origin)for(const k of await c.keys()){const x=new URL(k.url);if(x.origin===u.origin&&x.pathname===u.pathname&&x.search!==u.search)await c.delete(k)}
 await c.put(u.href,res);
};
const limit=(p,ms)=>Promise.race([p,new Promise((_,no)=>setTimeout(()=>no(Error('timeout')),ms))]);
self.addEventListener('install',e=>{
 self.skipWaiting();
 e.waitUntil((async()=>{try{
  const res=await fetch('./',{cache:'no-cache'}),html=await res.clone().text();await put('./',res);
  const files=[...html.matchAll(/(?:src|href)="([^":]+)"/g)].map(m=>m[1]).concat('config.js','logo.png');
  await Promise.all(files.map(f=>fetch(f).then(r=>put(f,r)).catch(()=>{})));
 }catch(x){}})());
});
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 for(const k of await caches.keys())if(k.startsWith('tsi-so-app-')&&k!==C)await caches.delete(k);
 await self.clients.claim();
})()));
self.addEventListener('message',e=>{
 if(e.data?.type!=='CACHE')return;
 e.waitUntil(Promise.all((e.data.urls||[]).filter(u=>String(u).startsWith('https://esm.sh/')).map(async u=>{if(!await caches.match(u))await fetch(u,{mode:'cors'}).then(r=>put(u,r)).catch(()=>{})})));
});
self.addEventListener('fetch',e=>{
 const q=e.request,u=new URL(q.url);
 if(q.method!=='GET')return;
 const own=u.origin===self.location.origin;
 if(own&&q.mode==='navigate'){
  e.respondWith((async()=>{
   try{const r=await limit(fetch(u.href,{cache:'no-cache'}),2500);if(r.ok)e.waitUntil(put('./',r.clone()));return r}
   catch(x){return await caches.match('./')||fetch(q)}
  })());return;
 }
 if(own&&u.pathname.endsWith('/version.json'))return;
 if(own&&(u.searchParams.has('v')||/\.png$/.test(u.pathname))||u.origin==='https://esm.sh'){
  e.respondWith((async()=>{const hit=await caches.match(q.url);if(hit)return hit;const r=await fetch(q);if(r.type!=='opaque')e.waitUntil(put(q.url,r.clone()));return r})());return;
 }
 if(own&&/\.(js|css|webmanifest)$/.test(u.pathname))e.respondWith((async()=>{
  try{const r=await limit(fetch(q),4000);e.waitUntil(put(q.url,r.clone()));return r}catch(x){return await caches.match(q.url)||fetch(q)}
 })());
});
