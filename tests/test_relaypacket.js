// Run with node tests/test_relaypacket.js. No file handles, project data or timers.
'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/relaypacket.js'),'utf8');
const {makeRelayPacket,checkRelayReceipt,relayInstruction}=vm.runInNewContext(
 source+'\n;({makeRelayPacket,checkRelayReceipt,relayInstruction})',
 {crypto:require('node:crypto').webcrypto}
);
const session={id:'0a123456789abcde',jobId:'A1B2C3D4'};
const group={name:'任务03',files:['part_0002.txt','part_0009.txt','part_10000.txt']};
const batch=group.files.slice(0,2);
const make=(round=1,files=batch)=>makeRelayPacket(session,group,round,files);
const packet=make(),copy=JSON.parse(JSON.stringify(packet));
assert.equal(packet.terms,'output/glossary.tsv');
assert.equal(packet.receipt,'done_0001.json');
assert.equal(packet.group,group.name);
assert.equal(packet.version,2);
assert.match(packet.code,/^[0-9a-f]{32}$/);
assert.equal(make(10001).receipt,'done_10001.json');
assert.equal(make(2,[group.files[2]]).terms,'output/glossary.tsv');
assert.deepEqual(copy.files,batch);
assert.notEqual(packet.files,batch);
assert.equal(copy.example.completed,2);
assert.equal(copy.example.stopped,true);
const reply=JSON.stringify(copy.example);
assert.equal(checkRelayReceipt(copy,reply),true);
assert.equal(checkRelayReceipt(packet,JSON.stringify(copy.example,null,2)+'\r\n'),true);
// A smaller count needs a matching on-disk count, independently verified
// by the caller. Old workers may still return the original full example.
const partial=JSON.stringify({...copy.example,completed:1});
assert.equal(checkRelayReceipt(copy,partial,1),true);
assert.equal(checkRelayReceipt(copy,reply,1),true);
for(const n of [0,3,1.5,'1',null])assert.throws(()=>checkRelayReceipt(copy,reply,n));
const large=makeRelayPacket(session,{...group,files:[...group.files,'part_10001.txt']},
  1,[...group.files,'part_10001.txt']);
assert.throws(()=>checkRelayReceipt(large,JSON.stringify(large.example),1));
assert.equal(checkRelayReceipt(large,JSON.stringify({...large.example,completed:2}),2),true);
assert.throws(()=>checkRelayReceipt(large,JSON.stringify({...large.example,completed:2}),3));
assert.throws(()=>checkRelayReceipt(large,JSON.stringify({...large.example,completed:2,stopped:false}),2));
assert.throws(()=>checkRelayReceipt(large,JSON.stringify({...large.example,completed:2,code:packet.code}),2));
const another=make();
assert.notEqual(packet.code,another.code);
assert.throws(()=>checkRelayReceipt(another,reply),/回执码/);
for(const patch of [
 {sessionId:'123456789abcde00'},{jobId:'00000000'},{group:'任务04'},
 {round:2},{round:'1'},{completed:1},{completed:'2'},{stopped:false},
 {stopped:'true'},{extra:'ignored'},{code:undefined},{code:another.code}
])assert.throws(()=>checkRelayReceipt(packet,JSON.stringify({...copy.example,...patch})));
for(const bad of [
 null,{},'',reply.slice(0,-1),'~~~json\n'+reply+'\n~~~','[]','null',
 reply.replace('"stopped":true','"stopped":false,"stopped":true'),
 reply.replace('"stopped":true','"\\u0073topped":false,"stopped":true'),
 reply.replace('"round":1','"round":1.00000000000000000001'),
 reply+' '.repeat(4096)
])assert.throws(()=>checkRelayReceipt(packet,bad));
for(const files of [[],null,[batch[0],batch[0]],['part_0001.txt'],['../part_0002.txt'],['review_0001.json']])
 assert.throws(()=>make(1,files));
for(const round of [0,1.5,-1,'1',Infinity])assert.throws(()=>make(round));
assert.throws(()=>makeRelayPacket(session,{name:'任务03',files:['../a']},1,['../a']));
assert.throws(()=>makeRelayPacket(session,group,2,batch,true));
const end=makeRelayPacket(session,group,3,[],true);
assert.ok(end.end&&end.files.length===0&&end.receipt===null&&end.terms===null);
assert.throws(()=>checkRelayReceipt(end,reply));
assert.throws(()=>relayInstruction({...session,id:'../x'},group,1));
assert.throws(()=>relayInstruction(session,{name:'任务01/..'},1));
const command=relayInstruction(session,group,3);
assert.ok(command.length<=600);
for(const snippet of [
 '任务03',session.jobId,'relay_'+session.id,'go_0003.json','STOP.txt','TASK.txt',
 'end:true','output/glossary.tsv','严禁覆盖','example','receipt','15 秒','10 分钟',
 '不与其他组同步','漏写','completed','禁止访问上级','禁止联网','脚本','排程','停写','无法等待'
])assert.ok(command.includes(snippet),snippet);
console.log('PASS relay packets, strict receipts, restart and end instructions');
