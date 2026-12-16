const fs=require('node:fs');const {spawnSync}=require('node:child_process');
const file=process.argv[2]||'../audit-reports/ui-2026-12-06/baseline/failures.json';
const failures=JSON.parse(fs.readFileSync(file,'utf8'));
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const grep=failures.map(f=>escape(f.title)).join('|');
const result=spawnSync('npx',['playwright','test','--config=playwright.audit.config.ts','--grep',grep],{stdio:'inherit',env:process.env});
process.exitCode=result.status||0;
