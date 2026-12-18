const C='asikurt-v41',F=['./','index.html','manifest.json','transport-data.js','icon-192.png','icon-512.png','apk-builder.js','apk-maker/','apk-maker/index.html','apk-maker/style.css','apk-maker/config.js','apk-maker/app.js','apk-template/manifest.json','apk-template/files/gitignore.txt','apk-template/files/README.md','apk-template/files/build.gradle','apk-template/files/gradle.properties','apk-template/files/settings.gradle','apk-template/files/workflow.yml','apk-template/files/app-build.gradle','apk-template/files/AndroidManifest.xml','apk-template/files/MainActivity.java','apk-template/files/prepare.py','apk-template/files/styles.xml','apk-template/files/launcher.xml','apk-template/files/launcher-round.xml'];
self.addEventListener('install',e=>{e.waitUntil((async()=>{
  const c=await caches.open(C);
  await Promise.all(F.map(async path=>{
    const url=new URL(path,self.registration.scope).href;
    const response=await fetch(url,{cache:'reload'});
    if(!response.ok)throw new Error(`Önbellek dosyası alınamadı: ${path}`);
    await c.put(url,response);
  }));
  await self.skipWaiting();
})())});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('asikurt-')&&x!==C).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{const r=e.request,u=new URL(r.url);if(r.method!=='GET'||u.origin!==location.origin||!F.some(x=>new URL(x,self.registration.scope).pathname===u.pathname))return;
e.respondWith(fetch(r.url,{cache:'no-store'}).then(async res=>{if(res.ok)await caches.open(C).then(c=>c.put(r.url,res.clone()));return res}).catch(async error=>{
  const cached=await caches.match(r.url)||await caches.match(new URL('index.html',self.registration.scope).href);
  if(cached)return cached;
  throw error;
}))});
