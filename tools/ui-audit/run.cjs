const fs=require('node:fs');const path=require('node:path');
const {chromium}=require('playwright');const {AxeBuilder}=require('@axe-core/playwright');
const {inventory,root}=require('./inventory.cjs');const {response,profile}=require('./fixtures.cjs');
const flags=process.argv.slice(2);const option=(name,fallback)=>{const i=flags.indexOf(name);return i<0?fallback:flags[i+1];};
const base=option('--url','http://127.0.0.1:4511');
if(!['localhost','127.0.0.1'].includes(new URL(base).hostname))throw Error('UI audit can run only on loopback with fixture data');
const output=path.resolve(option('--output','../audit-reports/ui-2026-12-06/exploratory'));
const variants=option('--variants','desktop,phone,tablet,dark').split(',');const modes=option('--modes','populated').split(',');
const subviews=flags.includes('--subviews');
const only=option('--only','');const spec=inventory();const screens=spec.screens.filter(s=>!only||new RegExp(only).test(s.route));
const views={desktop:{width:1440,height:1000},phone:{width:390,height:844},tablet:{width:820,height:1180},dark:{width:1440,height:1000}};
for(const variant of variants)if(!views[variant])throw Error('Unknown viewport: '+variant);
for(const mode of modes)if(!['populated','empty','error'].includes(mode))throw Error('Unknown state: '+mode);
fs.mkdirSync(path.join(output,'screenshots'),{recursive:true});
const grants=new Set(['page:assistant:view']);
function scan(dir){for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,entry.name);if(entry.isDirectory())scan(p);else if(/\.(ts|html)$/.test(p)){const s=fs.readFileSync(p,'utf8');for(const m of s.matchAll(/page:[a-z][a-z0-9:-]+/g)){const key=m[0].replace(/:+$/,'');grants.add(key.includes(':view')?key:key+':view');}for(const m of s.matchAll(/has(?:Widget|Action)\(['"]([^'"]+)['"],\s*['"]([^'"]+)['"]/g))grants.add('page:'+m[1]+':'+m[2]);}}}
scan(path.join(root,'src/app'));
for(const screen of spec.screens){const matches=screen.permission.matchAll(/page:[a-z0-9:-]+/g);for(const m of matches){const baseKey=m[0];for(const action of ['view','create','edit','delete','export','settings'])grants.add(baseKey+':'+action);}}
function jwt(){return [{alg:'HS256',typ:'JWT'},{sub:'1',exp:Math.floor(Date.now()/1000)+86400}].map(o=>Buffer.from(JSON.stringify(o)).toString('base64url')).join('.')+'.qa';}
const results=[];const queue=[];for(const screen of screens)for(const variant of variants)for(const mode of modes)queue.push({screen,variant,mode});
function save(){fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({date:new Date().toISOString(),base,fixtureData:true,inventory:spec,variants,modes,results},null,2));}
function tidyViolations(items){return items.map(v=>({id:v.id,impact:v.impact,description:v.description,help:v.help,helpUrl:v.helpUrl,tags:v.tags,nodes:v.nodes.map(n=>({target:n.target,html:n.html,failureSummary:n.failureSummary,any:n.any.map(a=>({id:a.id,data:a.data,message:a.message}))}))}));}
async function inspect(page, item, subview='default') {
 const {screen,variant,mode}=item;const name=screen.route.replace(/[^a-z0-9]+/gi,'-').replace(/^-|-$/g,'')+'-'+variant+'-'+mode+(subview==='default'?'':'-'+subview.replace(/[^a-z0-9]+/gi,'-'));
 await page.evaluate(()=>document.fonts.ready);await page.waitForTimeout(200);
 const measures=await page.evaluate(()=>{
  const visible=el=>{const r=el.getBoundingClientRect(),s=getComputedStyle(el);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none';};
  const describe=el=>({tag:el.tagName.toLowerCase(),id:el.id,text:(el.innerText||el.getAttribute('aria-label')||'').trim().slice(0,110)});
  const duplicateIds=[...document.querySelectorAll('[id]')].reduce((out,el)=>{if(visible(el))(out[el.id]??=[]).push(describe(el));return out;},{});
  return {title:document.title,headings:[...document.querySelectorAll('h1,h2')].filter(visible).map(el=>el.innerText.trim()),
   width:innerWidth,pageWidth:document.documentElement.scrollWidth,pageHeight:document.documentElement.scrollHeight,
   overflow:document.documentElement.scrollWidth>innerWidth+2,
   duplicates:Object.fromEntries(Object.entries(duplicateIds).filter(([,rows])=>rows.length>1)),
   controls:[...document.querySelectorAll('input,select,textarea,button')].filter(visible).length,
   dialogs:[...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].filter(visible).map(describe),
   text:document.body.innerText.slice(-18000)};
 });
 let violations=[],axeError='';
 try {const axe=await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();violations=tidyViolations(axe.violations);} catch(error){axeError=error.message;}
 const screenshot=path.join('screenshots',name+'.png');
 await page.screenshot({path:path.join(output,screenshot),fullPage:true,animations:'disabled',timeout:15000});
 return {name,route:screen.route,label:screen.label,role:screen.role,variant,mode,subview,actual:new URL(page.url()).pathname,screenshot,measures,violations,axeError};
}
(async()=>{const browser=await chromium.launch({headless:true,args:['--host-resolver-rules=MAP stmapi.stmcnc.com 127.0.0.1, MAP stmmexa.stmcnc.com 127.0.0.1']});try{
 async function worker(){while(queue.length){const item=queue.shift();const {screen,variant,mode}=item;
  const context=await browser.newContext({viewport:views[variant],colorScheme:variant==='dark'?'dark':'light',reducedMotion:'reduce',serviceWorkers:'block'});
  const errors=[],requests=[];const page=await context.newPage();
  page.on('pageerror',e=>errors.push({message:e.message,stack:e.stack?.slice(0,4000)}));
  await context.routeWebSocket(/.*/,socket=>socket.close());
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.pathname.startsWith('/api/')){
    requests.push({path:url.pathname,method:route.request().method()});const data=response(url,mode);const status=data?.__status||200;
    return route.fulfill({status,json:data});
   }return url.origin===new URL(base).origin?route.continue():route.abort();});
  if(screen.role!=='public')await context.addInitScript(({token,owner,grants,profile,dark})=>{
   const user={...profile,roles:[owner?'SNT_SUPER':'COMPANY_ADMIN'],is_snt_super:owner,company_id:owner?null:4,company_permissions:owner?[]:grants,permissions:grants};
   localStorage.setItem('token',token);localStorage.setItem('refreshToken',token);localStorage.setItem('user',JSON.stringify(user));localStorage.setItem('theme',dark?'dark':'light');
  },{token:jwt(),owner:screen.role==='owner',grants:[...grants],profile,dark:variant==='dark'});
  try {
   const route=screen.route.replace(':id','1').replace(':token','qa-invalid-token');
   await page.goto(base+route,{waitUntil:'networkidle',timeout:20000});
   await page.waitForTimeout(250);
   const result=await inspect(page,item);result.errors=[...errors];result.requests=[...requests];result.routeMismatch=result.actual!==route;results.push(result);save();
   console.log(JSON.stringify({done:results.length,route:screen.route,variant,mode,actual:result.actual,js:errors.length,a11y:result.violations.map(v=>v.id),overflow:result.measures.overflow}));
   if(subviews && mode==='populated' && ['desktop','phone'].includes(variant)) {
    const names=await page.getByRole('tab').allTextContents();
    for(const raw of names.slice(0,10)) {
     const name=raw.trim();const tab=page.getByRole('tab').filter({hasText:raw}).first();
     if(!await tab.isVisible()||await tab.isDisabled())continue;
     try{await tab.click({timeout:4000});await page.waitForTimeout(350);const view=await inspect(page,item,'tab-'+name);view.errors=[...errors];results.push(view);save();}catch(error){results.push({route:screen.route,label:screen.label,variant,mode,subview:'tab-'+name,fatal:error.message});save();}
    }
    const add=page.getByRole('button',{name:/^(?:\+\s*)?(?:Add |New |Create |Start (?:a )?job)/i}).filter({visible:true}).first();
    if(await add.count() && await add.isEnabled()) {
     const name=await add.innerText();
     try{await add.click({timeout:4000});await page.waitForTimeout(250);const view=await inspect(page,item,'form-'+name);view.errors=[...errors];results.push(view);save();await page.keyboard.press('Escape');}catch(error){results.push({route:screen.route,label:screen.label,variant,mode,subview:'form-'+name,fatal:error.message});save();}
    }
   }

  }catch(error){results.push({route:screen.route,label:screen.label,variant,mode,fatal:error.message,errors,requests});save();console.log(JSON.stringify({route:screen.route,variant,mode,fatal:error.message}));}
  finally{await context.close();}
 }}
 await Promise.all([worker(),worker()]);
}finally{await browser.close();save();}
 const findings=results.filter(r=>r.fatal||r.routeMismatch||r.errors?.length||r.axeError||r.violations?.length||r.measures?.overflow||Object.keys(r.measures?.duplicates||{}).length);
 console.log(JSON.stringify({snapshots:results.length,screens:screens.length,findings:findings.length}));
 if(findings.length)process.exitCode=1;
})().catch(error=>{console.error(error);process.exitCode=1;});
