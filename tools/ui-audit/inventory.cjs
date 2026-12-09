const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.resolve(__dirname, '../..');
const LABELS = {
 '/login':'Sign in','/forgot-password':'Forgot password','/reset-password/:token':'Reset / set password',
 '/dashboard':'Live machine overview','/factory':'Factory overall','/maintenance-dashboard':'Maintenance dashboard',
 '/preventive-maintenance':'Breakdown dashboard','/periodic-maintenance':'Schedule dashboard','/alarm-report':'Alarm analytics',
 '/downtime-analysis':'Downtime analytics','/operator-performance':'Operator performance','/oee-dashboard':'OEE dashboard',
 '/energy-tariff':'Energy tariff','/hour-rates':'Machine hour rates','/energy-dashboard':'Energy dashboard','/maintenance-report':'Maintenance report',
 '/dashboard/live/:id':'Machine live detail','/component':'Components','/machines':'Machines','/shifts':'Shifts','/operators':'Operators',
 '/assignments':'Operator-machine assignment','/assignments/operator-shift':'Operator-shift assignment','/machine-shifts':'Machine-shift assignment',
 '/plants':'Plants','/lines':'Production lines','/reports':'Reports (five tabs)','/charts':'Production charts','/quality':'Quality',
 '/job':'Jobs','/programs':'Program transfer','/alarms':'Alarm management','/downtime':'Downtime management','/maintenance':'Maintenance tickets',
 '/profile':'Profile','/settings':'Settings','/notifications':'Notifications','/assistant':'Mexa AI full page',
 '/admin/companies':'Companies and access','/admin/plans':'Plan catalogue','/admin/licensing':'Deployment licensing',
 '/admin/users':'Users / company admins','/admin/roles':'Roles and permissions','/no-access':'Access denied'
};
function inventory() {
 const source=ts.createSourceFile('routes.ts',fs.readFileSync(path.join(root,'src/app/app.routes.ts'),'utf8'),ts.ScriptTarget.Latest,true);
 const screens=[], redirects=[];
 const get=(obj,key)=>obj.properties.find(p=>p.name?.getText(source).replace(/['"]/g,'')===key)?.initializer;
 function walk(array,prefix='') {
  for(const obj of array.elements) {
   if(!ts.isObjectLiteralExpression(obj))continue;
   const key=get(obj,'path');if(!key||!ts.isStringLiteral(key))continue;
   const route='/'+[prefix,key.text].filter(Boolean).join('/');
   const component=get(obj,'loadComponent'), children=get(obj,'children'), redirect=get(obj,'redirectTo');
   if(component&&!children) {
    if(!LABELS[route])throw Error('Add the new routed screen to the UI audit inventory: '+route);
    screens.push({route,label:LABELS[route],component:component.getText(source).match(/import\('([^']+)'\)/)?.[1],
      role:route.startsWith('/admin/companies')||route.startsWith('/admin/plans')||route.startsWith('/admin/licensing')?'owner':
        ['/login','/forgot-password','/reset-password/:token'].includes(route)?'public':'company',
      permission:get(obj,'canActivate')?.getText(source)||''});
   }
   if(redirect)redirects.push({route,to:redirect.getText(source)});
   if(children&&ts.isArrayLiteralExpression(children))walk(children,route.replace(/^\//,''));
  }
 }
 function visit(node){if(ts.isVariableDeclaration(node)&&node.name.getText(source)==='routes')walk(node.initializer);else ts.forEachChild(node,visit);}
 visit(source);
 return {screens,redirects,shell:'/'};
}
module.exports={inventory,root};
if(require.main===module)console.log(JSON.stringify(inventory(),null,2));
