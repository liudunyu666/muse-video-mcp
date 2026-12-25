'use strict'
// Run the actual worker against Chrome API doubles and a real native stdio process.
// No browser profiles, registry writes, network calls or Muse credits are used.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const vm=require('node:vm')
const {spawnSync,spawn,execFileSync}=require('node:child_process')
const {randomUUID}=require('node:crypto')
const {once}=require('node:events')
const {createBridge}=require('../bridge.cjs')
const {idFor}=require('../host-setup.cjs')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const little=os.endianness()==='LE'
const thread='https://muse.ai/thread/'+randomUUID()
const other='https://muse.ai/thread/'+randomUUID()
function fixture(t){
  const base=fs.mkdtempSync(path.join(__dirname,'.local-test-'))
  const dir=path.join(base,'中文 test')
  fs.mkdirSync(dir)
  t.after(()=>fs.rmSync(base,{recursive:true,force:true,maxRetries:5}))
  for(const file of ['native.cjs','host-setup.cjs','setup.cjs','server.cjs','bridge.cjs','package.json','check.cjs','extension']){
    fs.cpSync(path.join(__dirname,'..',file),path.join(dir,file),{recursive:true})
  }
  const runtime=path.join(dir,'runtime')
  const prepare=()=>execFileSync(process.execPath,[path.join(dir,'setup.cjs'),'--prepare-only'])
  prepare()
  const read=n=>JSON.parse(fs.readFileSync(path.join(runtime,n),'utf8'))
  const conf=read('extension/instance.json')
  const origin='chrome-extension://'+conf.id+'/'
  return {dir,runtime,origin,conf,prepare,read,bridge:createBridge(runtime,4700)}
}
async function eventually(fn){
  for(let i=0;i<150;i++){
    if(await fn())return
    await sleep(35)
  }
  throw Error('Timed out: '+String(fn))
}
function event(){
  const callbacks=[]
  return {addListener:fn=>callbacks.push(fn),fire:(...args)=>callbacks.map(fn=>fn(...args))}
}
async function start(f,s){
  const client=spawn(process.execPath,[path.join(f.dir,'native.cjs'),f.origin],{stdio:'pipe'})
  const exited=once(client,'exit')
  const message=event(),disconnect=event()
  let buffer=Buffer.alloc(0),stopped=false,context,background
  client.stdout.on('data',chunk=>{
    buffer=Buffer.concat([buffer,chunk])
    while(buffer.length>=4){
      const len=little?buffer.readUInt32LE(0):buffer.readUInt32BE(0)
      if(buffer.length<4+len)break
      const m=JSON.parse(buffer.subarray(4,4+len))
      buffer=buffer.subarray(4+len)
      message.fire(m)
    }
  })
  const port={onMessage:message,onDisconnect:disconnect,disconnect(){client.stdin.end()},postMessage(m){
    const bytes=Buffer.from(JSON.stringify(m))
    const h=Buffer.alloc(4)
    little?h.writeUInt32LE(bytes.length):h.writeUInt32BE(bytes.length)
    // Deliberately split the header and body.
    client.stdin.write(h.subarray(0,2));client.stdin.write(Buffer.concat([h.subarray(2),bytes]))
  }}
  const chrome={
    storage:{local:{get:async()=>structuredClone(s.prefs),set:async obj=>Object.assign(s.prefs,structuredClone(obj))}},
    runtime:{id:f.conf.id,getURL:p=>f.origin+p,connectNative:name=>{assert.equal(name,f.conf.name);return port},
      onInstalled:event(),onMessage:event(),onStartup:event()},
    action:{onClicked:event()},alarms:{create:async()=>{},onAlarm:event()},
    tabs:{query:async()=>s.tabs.map((url,i)=>({id:i+1,title:'Test session',url}))},
    permissions:{contains:async()=>s.allow},
    downloads:{download:async({url})=>{s.saved=url;return 7},search:async()=>[{state:'complete'}]},
    scripting:{executeScript:async({args})=>{
      const [action,url,prompt]=args
      if(action==='inspect')return [{result:{state:'ready',doc:'doc-'+url,occupied:!!s.occupied,media:s.media.slice(),playable:s.media.slice()}}]
      if(action==='download')return [{result:{url:'https://cdn.example.invalid/test.mp4'}}]
      assert.equal(action,'direct');assert.equal(url,thread);assert.match(prompt,/示例/)
      assert.equal(f.read('status.json').jobState,'submitting')
      s.sends++
      return [{result:{clicked:true,cleared:true}}]
    }}
  }
  const world={chrome,console,URL,importScripts:()=>{},musePage(){},
    fetch:async()=>({json:async()=>f.conf}),setTimeout,clearTimeout,
    setInterval:func=>{background=func}}
  context=vm.createContext(world)
  vm.runInContext(fs.readFileSync(path.join(f.runtime,'extension','worker.js'),'utf8'),context)
  const query=(type,params={})=>new Promise(resolve=>{
    chrome.runtime.onMessage.fire({type,...params},{id:f.conf.id,url:f.origin+'panel.html'},resolve)
  })
  const stop=async()=>{if(!stopped){stopped=true;client.stdin.end();await exited}}
  try{
    await eventually(async()=>(await query('view')).connected)
    return {query,stop,tick:async()=>{background();return query('view')}}
  }catch(e){await stop();throw e}
}
test('V1 migration keeps old data isolated, refuses to replace a backup',t=>{
  const f=fixture(t)
  const conf={installId:f.conf.installId,statusPath:f.conf.statusPath}
  fs.writeFileSync(path.join(f.runtime,'extension/instance.json'),JSON.stringify(conf))
  fs.writeFileSync(path.join(f.runtime,'extension/manifest.json'),JSON.stringify({version:'1.0.0'}))
  fs.writeFileSync(path.join(f.runtime,'extension/request.json'),JSON.stringify({prompt:'old draft'}))
  const {backupV1}=require(path.join(f.dir,'setup.cjs'))
  backupV1()
  f.prepare()
  const old=path.join(f.dir,'runtime-v1-backup/extension/request.json')
  assert.equal(JSON.parse(fs.readFileSync(old)).prompt,'old draft')
  assert.deepEqual(f.read('request.json'),{})
  assert.notEqual(f.read('extension/instance.json').installId,f.conf.installId)
  assert.throws(backupV1)
})
test('native identity is per-install, stable and origin-restricted',t=>{
  const f=fixture(t)
  const manifest=f.read('extension/manifest.json')
  const host=f.read(f.conf.name+'.json')
  assert.equal(idFor(manifest.key),f.conf.id)
  assert.deepEqual(host.allowed_origins,[f.origin])
  f.prepare()
  assert.equal(f.read('extension/instance.json').id,f.conf.id)
  const r=spawnSync(process.execPath,[path.join(f.dir,'native.cjs'),'chrome-extension://wrong/'],{input:'',timeout:4000})
  assert.equal(r.status,1)
  assert.equal(r.stdout.length,0)
})
test('background flow without panel, roundtrip, draft, receipt, video and restart', {timeout:25000},async t=>{
  const f=fixture(t),s={prefs:{},tabs:[thread],sends:0,media:[],allow:true}
  let app=await start(f,s)
  try{
    assert.equal((await app.query('view')).target,thread)
    const {call}=f.bridge
    await eventually(async()=>(await call('muse_status')).selfTest)
    assert.equal((await call('muse_check')).roundTrip,true)
    await assert.rejects(call('muse_generate',{prompt:'示例'}))
    assert.equal((await call('muse_draft',{prompt:'仅预览'})).receipt,true)
    assert.equal(s.sends,0)
    assert.equal((await app.query('direct',{enable:true,target:thread})).direct,true)
    await sleep(30)
    const r=await call('muse_generate',{prompt:'示例测试'})
    assert.equal(r.jobState,'sent_click')
    assert.equal(s.sends,1)
    await assert.rejects(call('muse_generate',{prompt:'示例测试'}))
    s.media=['test-video']
    await app.tick();await app.tick()
    assert.equal((await call('muse_status')).jobState,'video_ready')
    assert.equal((await call('muse_download',{job_id:r.jobId})).jobState,'downloading')
    await app.tick()
    assert.equal((await call('muse_status')).jobState,'downloaded')
    assert.equal(s.saved,'https://cdn.example.invalid/test.mp4')
    assert.ok(!JSON.stringify(f.read('status.json')).includes('示例'))
    const before=f.read('status.json').channel
    await app.stop()
    assert.equal((await call('muse_status')).connected,false)
    app=await start(f,s)
    assert.notEqual(f.read('status.json').channel,before)
    assert.equal((await call('muse_check')).direct,true)
    assert.equal(s.sends,1)
    s.tabs=[other]
    assert.equal((await app.tick()).state,'closed')
    assert.equal((await app.query('select',{url:other})).direct,false)
    assert.equal(s.sends,1)
  }finally{await app.stop()}
})
test('multiple sessions, duplicate tabs, existing drafts and untrusted links', {timeout:15000},async t=>{
  const f=fixture(t),s={prefs:{},tabs:[thread,other],sends:0,media:[],allow:false}
  const app=await start(f,s)
  try{
    assert.equal((await app.query('view')).state,'choose')
    assert.ok((await app.query('select',{url:'https://example.org/'})).error)
    assert.equal((await app.query('select',{url:thread})).target,thread)
    s.tabs=[thread,thread]
    assert.equal((await app.tick()).state,'duplicate')
    s.tabs=[thread];s.occupied=true
    assert.equal((await app.tick()).state,'occupied')
    assert.ok((await app.query('direct',{enable:true,target:thread})).error)
    assert.equal(s.sends,0)
  }finally{await app.stop()}
})
