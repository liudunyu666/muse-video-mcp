'use strict'
// Chrome Native Messaging: one process per connected extension. Never log to stdout.
const fs=require('node:fs')
const os=require('node:os')
const path=require('node:path')
const {randomUUID}=require('node:crypto')
const {validate}=require('./host-setup.cjs')
const dir=path.join(__dirname,'runtime')
const read=file=>JSON.parse(fs.readFileSync(path.join(dir,file),'utf8'))
const own=read('extension/instance.json')
validate(own)
if(process.argv[2]!=='chrome-extension://'+own.id+'/')process.exit(1)
const little=os.endianness()==='LE'
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x)
const channel=randomUUID()
const lock=path.join(dir,'native.lock')
function takeLock(){
  for(let attempt=0;attempt<2;attempt++){
    try{fs.writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});return true}
    catch(e){
      if(e.code!=='EEXIST')throw e
      const owner=Number(fs.readFileSync(lock,'utf8'))
      if(!Number.isSafeInteger(owner)||owner<1)return false
      try{process.kill(owner,0);return false}
      catch(err){if(err.code!=='ESRCH')return false}
      fs.unlinkSync(lock)
    }
  }
  return false
}
function send(obj){
  const body=Buffer.from(JSON.stringify(obj))
  if(body.length>128*1024)throw Error('Frame too large')
  const size=Buffer.alloc(4)
  little?size.writeUInt32LE(body.length):size.writeUInt32BE(body.length)
  process.stdout.write(Buffer.concat([size,body]))
}
function run(){
  if(!takeLock()){
    send({type:'busy'})
    process.stdin.destroy()
    return
  }
  let status={version:1,installId:own.installId,channel,state:'disconnected',jobState:'idle'}
  function persist(){
    const tmp=path.join(dir,'status.'+process.pid+'.tmp')
    try{
      fs.writeFileSync(tmp,JSON.stringify({...status,updatedAt:Date.now()}),{mode:0o600})
      fs.renameSync(tmp,own.statusPath)
    }finally{try{fs.unlinkSync(tmp)}catch{}}
  }
  process.once('exit',()=>{
    try{
      if(fs.readFileSync(lock,'utf8')===String(process.pid)){
        status.state='disconnected'
        status.direct=false
        try{persist()}finally{fs.unlinkSync(lock)}
      }
    }catch{}
  })
  process.stdout.on('error',()=>process.exit(1))
  process.stdin.on('end',()=>process.exit(0))
  process.stdin.on('error',()=>process.exit(1))
  const startupProbe=randomUUID()
  let lastActivity=Date.now(),sentJob='',sentProbe='',tested=false
  function receive(m){
    if(!m||m.channel!==channel||m.type!=='status'||!Number.isSafeInteger(m.seq))throw Error('Invalid message')
    if(typeof m.state!=='string'||!/^[a-z_]{1,22}$/.test(m.state)||!/^[a-z_]{1,24}$/.test(m.jobState))throw Error('Invalid state')
    for(const key of ['jobId','receipt','probe'])status[key]=uuid(m[key])?m[key]:''
    for(const key of ['direct','downloads','autoDownload'])status[key]=m[key]===true
    status.state=m.state
    status.jobState=m.jobState
    if(m.probe===startupProbe)status.selfTest=true
    persist()
    lastActivity=Date.now()
    send({type:'ack',channel,seq:m.seq})
    if(!tested){
      tested=true
      send({type:'probe',channel,id:startupProbe})
    }
  }
  let buffer=Buffer.alloc(0)
  process.stdin.on('data',part=>{
    try{
      buffer=Buffer.concat([buffer,part])
      while(buffer.length>=4){
        const len=little?buffer.readUInt32LE():buffer.readUInt32BE()
        if(len>65536||len===0)throw Error('Invalid frame')
        if(buffer.length<4+len)break
        receive(JSON.parse(buffer.subarray(4,len+4).toString('utf8')))
        buffer=buffer.subarray(len+4)
      }
    }catch{process.exit(1)}
  })
  persist()
  send({type:'hello',channel,installId:own.installId})
  setInterval(()=>{
    if(Date.now()-lastActivity>50000)process.exit(0)
    if(status.state==='disconnected')return
    for(const k of ['probe','request']){
      try{
        const filename=k+'.json'
        const st=fs.lstatSync(path.join(dir,filename))
        if(!st.isFile()||st.size>128*1024)continue
        const obj=read(filename)
        if(!uuid(obj.id)||obj.channel!==channel)continue
        if(k==='probe'&&obj.id!==sentProbe){
          sentProbe=obj.id
          send({type:k,channel,id:obj.id})
        }
        if(k==='request'&&obj.id!==sentJob&&obj.id!==status.receipt){
          sentJob=obj.id
          send({type:k,channel,request:obj})
        }
      }catch{/* A file may briefly be unavailable during an atomic replacement. */}
    }
  },450)
}
run()
