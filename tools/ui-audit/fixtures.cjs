const fs=require('node:fs');const path=require('node:path');const vm=require('node:vm');const ts=require('typescript');
const {root}=require('./inventory.cjs');
// Reuse the existing, reviewable contract fixtures without executing tests.
function examples(file,names) {
 const test=new Proxy(()=>{}, {get:(_,key)=>key==='describe'?new Proxy((...args)=>{const cb=args.at(-1);if(typeof cb==='function')cb();},{get:()=>()=>{}}):()=>{}});
 const sandbox={module:{exports:{}},exports:{},console,Date,URL,Buffer,setTimeout,clearTimeout,
  require:name=>name==='@playwright/test'||name.includes('/fixtures/auth')||name==='./fixtures/auth'?{test,expect:()=>{},localFixtureOrigin:()=> 'http://127.0.0.1:4511',seedAuth:()=>{},stubJwt:()=>''}:require(name)};
 const source=fs.readFileSync(path.join(root,'e2e',file),'utf8')+'\nmodule.exports={'+names.join(',')+'};';
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,sandbox,{filename:file});
 return sandbox.module.exports;
}
const dashboards=examples('mexa-dashboards.spec.ts',['maintenance','preventive','periodic','alarmReport','downtime','operator','oee','energy']);
const {dashboardResponse}=examples('dashboard.spec.ts',['dashboardResponse']);
const {factoryResponse}=examples('factory.spec.ts',['factoryResponse']);
const {partTiming,hourly}=examples('charts.spec.ts',['partTiming','hourly']);
const {report}=examples('maintenance-report.spec.ts',['report']);
const {companies,plans,users,roles,permissionModules}=examples('super-admin-flow.spec.ts',['companies','plans','users','roles','permissionModules']);
const now=new Date().toISOString();const wrap=data=>({status:'success',success:true,data});
const machines=[{id:1,machine_id:1,machine_serial_no:'CNC-01',name:'CNC-01',model:'STM VL850',controller_type:'FANUC',line_id:2,plant_id:1,company_id:4,is_active:true,spindle_rpm:12000}];
const shifts=[{id:10,shift_id:10,shift_name:'Morning shift',shift_code:'DAY',start_time:'08:00',end_time:'16:00',is_active:true}];
const operators=[{id:1,operator_name:'QA Operator',operator_code:'QA-001',skill_level:'Skilled',shift_id:10,shift_name:'Morning shift',is_active:true,machine_ids:[1],machine_count:1}];
const meta={machines,shifts,lines:[{id:2,name:'Production line A',plant_id:1}],plants:[{id:1,plant_name:'QA Plant',company_id:4}],operators};
const profile={id:1,username:'QA Administrator',email:'qa@example.test',company_id:4,plant_id:1,user_type:'ADMIN',company_name:'QA Fixture Company',is_active:true,roles:[{role_name:'COMPANY_ADMIN'}]};
const aliases={'factory':'factoryResponse','maintenance':'maintenance','preventive':'preventive','periodic':'periodic','alarms':'alarmReport','downtime':'downtime','operators':'operator','oee':'oee','energy':'energy'};
function response(url, mode='populated') {
 const p=url.pathname.replace(/^\/api/,'');
 if(p.includes('/notification-policy'))return wrap({enabled:false,version:0,counts:{machines:0}});
 if(p==='/notifications/unread-count')return {success:true,count:0};
 if(p==='/notifications/preferences')return wrap({alarm_notifications_enabled:true});
 if(p==='/auth/me')return mode==='error'?{__status:503,message:'QA simulated profile failure'}:wrap(profile);
 if(p==='/auth/refresh')return {success:false,message:'No test session refresh'};
 if(p==='/assistant/status')return wrap({enabled:true,name:'Mexa AI',welcome:'QA fixture assistant. No requests are sent to an AI service.',suggestions:['Show the production report'],allowance:{limit:50,used:0,remaining:50,resets_text:'midnight'}});
 if(p==='/licensing/capabilities')return {enabled:true,authority:true};
 if(mode==='error')return {__status:503,success:false,message:'QA simulated temporary failure. Please retry.'};
 const empty=mode==='empty';
 if(p==='/charts/meta'||p==='/oee/meta'||p==='/quality/meta')return wrap(empty?{machines:[],shifts:[],lines:[],operators:[],plants:[]}:meta);
 if(p.startsWith('/master/')) {const kind=p.split('/')[2];return wrap(empty?[]:kind.startsWith('machines')?machines:kind==='shifts'?shifts:kind==='plants'?meta.plants:[]);}
 if(p==='/companies/me')return wrap({id:4,company_name:'QA Fixture Company'});
 if(p==='/companies')return empty?[]:companies;
 if(p==='/plans')return empty?[]:plans;
 if(p==='/users')return empty?[]:users;
 if(p==='/roles')return empty?[]:roles;
 if(p==='/roles/pages/list')return empty?[]:permissionModules;
 if(p==='/roles/permissions/list')return [];
 if(p==='/licensing')return empty?[]:[{id:'qa-license',company_id:4,company_name:'QA Fixture Company',name:'QA cloud installation',deployment_mode:'cloud',max_machines:10,expires_at:new Date(Date.now()+86400000*30).toISOString(),status:'active',revision:1}];
 if(p==='/plants')return wrap(empty?[]:meta.plants);
 if(p==='/lines')return wrap(empty?[]:meta.lines);
 if(p==='/operators')return {...wrap(empty?[]:operators),meta:{page:1,total:empty?0:operators.length,totalPages:1,limit:10}};
 if(p==='/operators/1')return wrap(operators[0]);
 if(p==='/shifts')return wrap(empty?[]:shifts);
 if(p==='/machines')return {...wrap(empty?[]:machines),meta:{page:1,total:empty?0:machines.length,totalPages:1,limit:10}};
 if(p==='/components')return {...wrap(empty?[]:[{id:1,machine_id:1,machine_serial_no:'CNC-01',component_name:'QA Component',drawing_number:'QA-001',cycle_time:120,is_active:true}]),meta:{page:1,total:empty?0:1,totalPages:1,limit:10}};
 if(p==='/dashboard')return empty?{...dashboardResponse,machines:[],summary:{total:0,running:0,idle:0,alarm:0,offline:0}}:dashboardResponse;
 if(/^\/dashboard\/live\/[^/]+\/timeline$/.test(p))return wrap({shift:null,now:Date.now(),segments:[],breaks:[],totals:{elapsed:0,RUNNING:0,IDLE:0,ALARM:0,OFF:0,breaks:0}});
 if(/^\/dashboard\/live\/[^/]+\/spindle$/.test(p))return wrap({machine:{id:1,serial:'CNC-01',rated_rpm:12000},range:{key:'1h',from:Date.now()-3600000,to:Date.now(),bucket_seconds:60},thresholds:{load_high:80,load_overload:100},latest:null,points:[],summary:{samples:0,turning:0,first_at:null,last_at:null,load:{min:null,avg:null,max:null,high_pct:null,overload_pct:null},rpm:{min:null,avg:null,max:null,max_of_rated_pct:null},feed:{min:null,avg:null,max:null,feeding:0}}});
 if(/^\/dashboard\/live\/[^/]+\/cycle-time$/.test(p))return wrap({points:[],summary:{}});
 if(p.startsWith('/dashboard/live/'))return wrap({machine:machines[0],operator:operators[0],job:{part_name:'QA Component',part_number:'QA-001'},live:{status:'RUNNING',spindle_load:40,feed_rate:1000},shift:{shift_code:'DAY'},oee:{availability:80,performance:90,quality:98,oee:70.56},active_alarms:[],production:{produced:20,target:40},trend:[]});
 if(p.startsWith('/dashboard/maintenance-report'))return empty?report({tickets:[],by_machine:[],trend:[]}):report();
 const match=/^\/dashboard\/(factory|maintenance|preventive|periodic|alarms|downtime|operators|oee|energy)(?:\/|$)/.exec(p);
 if(match) {
  let result=match[1]==='factory'?factoryResponse:dashboards[aliases[match[1]]];
  if(empty){result=JSON.parse(JSON.stringify(result));const clear=value=>{for(const key of Object.keys(value)){if(Array.isArray(value[key]))value[key]=[];else if(value[key]&&typeof value[key]==='object')clear(value[key]);else if(typeof value[key]==='number')value[key]=0;}};clear(result.data);}
  return result;
 }
 if(p==='/quality')return wrap({machine:{machine_serial_no:'CNC-01',operator_name:'QA Operator',part_name:'QA Component'},production:{produced:empty?0:50,reject:2,rework:1,accepted:47,target_qty:100,quality_percent:94},oee:{oee:74.1,availability:100,performance:74.1,quality:94},hourly:[]});
 if(p==='/charts/parts')return empty?wrap([]):partTiming;
 if(p==='/charts/data')return empty?wrap({hourlyCount:[],totalProduced:0}):hourly;
 if(p==='/reports/machines')return wrap(empty?[]:machines.map(m=>({id:m.id,name:m.machine_serial_no})));
 if(p==='/reports/operators')return wrap(empty?[]:operators.map(o=>({id:o.id,name:o.operator_name})));
 if(p==='/reports/shifts')return wrap(empty?[]:shifts.map(o=>({id:o.id,name:o.shift_name})));
 if(p==='/oee/reports')return {success:true,data:[],pagination:{page:1,total:0,totalPages:1,limit:10},filters:{}};
 if(p.startsWith('/reports/'))return wrap({rows:[],summary:{},total:0,totalPages:1,page:1,columns:[],filters:{}});
 if(p==='/energy/settings')return wrap({currency:'INR',rate_per_kwh:8,overload_limit_kw:10});
 if(p==='/notifications')return {success:true,data:empty?[]:[{id:1,title:'QA alarm notification',message:'A simulated fixture alarm',is_read:false,created_at:now}],pagination:{page:1,total:empty?0:1,totalPages:1}};
 return {...wrap([]),meta:{page:1,total:0,totalPages:1},total:0,page:1,totalPages:1};
}
module.exports={response,profile,meta,machines,shifts,operators};
