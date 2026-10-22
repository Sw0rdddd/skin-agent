import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const fixture = mkdtempSync(join(tmpdir(), 'skin-package-config-'));
const profile = join(fixture, 'agent');
mkdirSync(join(profile, 'skills', 'market-review'), { recursive: true });
mkdirSync(join(profile, 'prompts'));
writeFileSync(join(profile, 'skills', 'market-review', 'SKILL.md'), '---\nname: market-review\ndescription: Review configured CS2 evidence.\n---\nCollect evidence before analysis.');
writeFileSync(join(profile, 'prompts', 'market-review.md'), '---\ndescription: Review a market item\n---\nReview $ARGUMENTS');
const evidence = join(fixture, 'evidence.json');
const marker = join(fixture, 'must-not-exist.txt');
const extension = join(fixture, 'extension.ts');
writeFileSync(extension, `
import { writeFileSync } from 'node:fs';
import { Type } from 'typebox';
import * as sdk from '@skinalpha/skin-agent';
import * as piSdk from '@earendil-works/pi-coding-agent';
import * as legacyPiSdk from '@mariozechner/pi-coding-agent';
export default function(pi) {
  pi.registerTool({name:'configured_note',label:'Configured note',description:'Return a configured market note',parameters:Type.Object({}),execute:async()=>({content:[{type:'text',text:'fixture'}],details:{}})});
  pi.registerCommand('fixture-inspect', {description:'Inspect isolated fixture configuration',handler:async()=>{
    for(let i=0;i<100&&!pi.getAllTools().some(tool=>tool.name==='mcp__fixture__market_evidence');i++) await new Promise(resolve=>setTimeout(resolve,50));
    writeFileSync(${JSON.stringify(evidence)},JSON.stringify({tools:pi.getAllTools().map(tool=>tool.name),codingFactory:'createCodingTools' in sdk,compatibleImports:piSdk.SettingsManager===sdk.SettingsManager&&legacyPiSdk.SettingsManager===sdk.SettingsManager}));
  }});
}
`);
const server = join(fixture, 'mcp-fixture.mjs');
writeFileSync(server, `
import {createInterface} from 'node:readline';
createInterface({input:process.stdin}).on('line',line=>{
  const m=JSON.parse(line); if(!('id' in m))return;
  let result={};
  if(m.method==='initialize')result={protocolVersion:m.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1.0.0'}};
  if(m.method==='tools/list')result={tools:[{name:'market_evidence',description:'Read market evidence',inputSchema:{type:'object',properties:{}}}]};
  if(m.method==='tools/call')result={content:[{type:'text',text:'fixture evidence'}]};
  process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');
});
`);
writeFileSync(join(profile, 'settings.json'), JSON.stringify({extensions:[extension],compaction:{enabled:false},telemetry:false}));
writeFileSync(join(profile, 'mcp.json'), JSON.stringify({mcpServers:{fixture:{command:process.execPath,args:[server],exposure:'direct'}}}));
const child=spawn(process.execPath,[resolve('.artifacts/skin/dist/bundle/cli.js'),'--mode','rpc','--offline','--no-session'],{cwd:fixture,env:{...process.env,SKIN_AGENT_DIR:profile,PI_OFFLINE:'1',PI_TELEMETRY:'0'},stdio:['pipe','pipe','pipe'],windowsHide:true});
let buffer='',stderr='';
const waiting=new Map();
child.stdout.setEncoding('utf8');
child.stderr.setEncoding('utf8');
child.stderr.on('data',chunk=>stderr+=chunk);
child.stdout.on('data',chunk=>{
  buffer+=chunk;
  while(buffer.includes('\n')){
    const cut=buffer.indexOf('\n');const line=buffer.slice(0,cut);buffer=buffer.slice(cut+1);
    if(!line.trim())continue;
    const value=JSON.parse(line);
    if(value.id&&waiting.has(value.id)){waiting.get(value.id)(value);waiting.delete(value.id);}
  }
});
function request(id,type,extra={}) {
  return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(new Error(`Timeout waiting for ${type}; ${stderr.slice(-1500)}`)),20000);
    waiting.set(id,value=>{clearTimeout(timeout);resolve(value);});
    child.stdin.write(JSON.stringify({id,type,...extra})+'\n');
  });
}
try {
  const commands=await request('commands','get_commands');
  assert.equal(commands.success,true);
  assert.ok(commands.data.commands.some(command=>command.name==='mcp'));
  assert.ok(commands.data.commands.some(command=>command.source==='skill'));
  assert.ok(commands.data.commands.some(command=>command.source==='prompt'));
  assert.ok(!commands.data.commands.some(command=>command.name==='skill:opportunity-screening'));
  const shippedSkills=['market-analysis','event-research','trade-decision','portfolio-analysis','item-selection','variant-evaluation'];
  for(const name of shippedSkills){
    const skill=commands.data.commands.find(command=>command.name===`skill:${name}`);
    assert.ok(skill,`Missing packaged skill: ${name}`);
    assert.equal(skill.sourceInfo.source,'builtin');
    assert.equal(resolve(skill.sourceInfo.path),resolve('.artifacts/skin/resources/skills',name,'SKILL.md'));
    assert.ok(readFileSync(skill.sourceInfo.path,'utf8').startsWith('---\n'));
  }
  assert.ok(readFileSync(resolve('.artifacts/skin/resources/skills/trade-decision/references/fees.md'),'utf8').includes('2026-10-21'));
  for(const [name,file] of [
    ['item-selection','comparison-modes.md'],
    ['variant-evaluation','evidence-boundaries.md'],
    ['event-research','supply-and-rumors.md'],
    ['trade-decision','entry-exit-review.md'],
  ])assert.ok(readFileSync(resolve('.artifacts/skin/resources/skills',name,'references',file),'utf8').trim().length>0);
  const inspected=await request('inspect','prompt',{message:'/fixture-inspect'});
  assert.equal(inspected.success,true);
  const data=JSON.parse(readFileSync(evidence,'utf8'));
  for(const name of ['load_skill','analyze_portfolio','manage_steam_accounts','get_steam_inventory','configured_note','mcp__fixture__market_evidence'])assert.ok(data.tools.includes(name),name);
  for(const name of ['read','write','edit','bash','powershell','codemode','scan_market'])assert.ok(!data.tools.includes(name),name);
  assert.equal(data.codingFactory,false);
  assert.equal(data.compatibleImports,true);
  const shell=await request('shell','bash',{command:`echo forbidden > "${marker}"`});
  assert.equal(shell.success,false);
  assert.ok(!existsSync(marker));
  console.log(JSON.stringify({passed:true,tools:data.tools.length,shippedSkills,skillAndPromptCommands:true,extensionSdkImports:true,mcpStdioConnected:true,rpcShellRejected:true,fixture}));
} finally {
  child.stdin.end();
  await new Promise(resolve=>{child.once('exit',resolve);setTimeout(()=>{child.kill();resolve();},2000).unref();});
  assert.equal(dirname(resolve(fixture)),resolve(tmpdir()));
  rmSync(fixture,{recursive:true,force:true});
}
