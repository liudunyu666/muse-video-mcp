'use strict'
// The server has no network listener. All paths are fixed relative to this copy.
const fs=require('node:fs')
const path=require('node:path')
const {randomUUID}=require('node:crypto')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const uuid=x=>typeof x==='string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(x)
const jobStates=['idle','draft_ready','submitting','sent_click','uncertain','blocked','expired','video_ready','review','downloading','downloaded','download_failed','browser_requested']
const states=['disconnected','unbound','choose','login','closed','duplicate','loading','missing','multiple','dialog','occupied','ready','error']
const enumOr=(x,set,other)=>set.includes(x)?x:other
const connectionHint='请确认已运行安装程序、在 Chrome 加载 runtime/extension，并保持 Chrome 运行。'
const notes={
  draft_ready:'草稿已到面板，尚未发送。',
  submitting:'正在提交，请勿重复发送。',
  sent_click:'助手点击了发送，尚不能确认 Muse 受理或生成成功。',
  uncertain:'提交结果不明，请在 Muse 检查。请勿自动重试。',
  blocked:'助手未能提交，请检查连接、已有草稿和重复标签页。',
  expired:'任务已过期。请先核实 Muse 是否收到过请求。',
  video_ready:'检测到新增视频，请核对内容。可用相同任务编号请求下载。',
  review:'无法可靠对应视频，请在 Muse 中核对。',
  downloading:'已请求下载，请稍后查询。',
  downloaded:'Chrome 报告下载完成，请查看本机下载目录的 Muse 文件夹。未校验视频内容。',
  browser_requested:'已请求 Chrome 保存页面视频，请检查浏览器下载记录。',
  download_failed:'下载未完成，请用 Muse 自带的保存按钮。'
}
function createBridge(base=path.join(__dirname,'runtime'), waitMs=12500){
  const file=name=>name==='instance'?path.join(base,'extension','instance.json'):path.join(base,name+'.json')
  function read(name){
    const target=file(name)
    if(!fs.existsSync(target)) throw Error('找不到本机运行文件，请先运行 node setup.cjs。')
    const stat=fs.lstatSync(target)
    if(!stat.isFile()||stat.size>128*1024) throw Error('本地通信文件异常。')
    return JSON.parse(fs.readFileSync(target,'utf8').replace(/^\uFEFF/,''))
  }
  function write(name,data){
    const target=file(name), temp=target+'.'+randomUUID()+'.tmp'
    try{
      fs.writeFileSync(temp,JSON.stringify(data),{flag:'wx',mode:0o600})
      fs.renameSync(temp,target)
    }finally{try{fs.unlinkSync(temp)}catch{}}
  }
  function readStatus(){
    const s=read('status')
    if(!uuid(s.installId)||s.installId!==read('instance').installId||s.version!==1) throw Error('连接文件来自不同安装，请重新配对。')
    const age=Date.now()-s.updatedAt
    const connected=uuid(s.channel)&&Number.isSafeInteger(s.updatedAt)&&age>=-3000&&age<=35000&&s.state!=='disconnected'
    const data={
      connected, state:connected?enumOr(s.state,states,'error'):'disconnected',
      selfTest:connected&&s.selfTest===true,
      direct:connected&&s.direct===true, downloads:connected&&s.downloads===true,
      autoDownload:connected&&s.autoDownload===true,
      jobId:uuid(s.jobId)?s.jobId:null,
      jobState:enumOr(s.jobState,jobStates,'idle'),
      ageSeconds:Number.isFinite(age)?Math.round(age/1000):null
    }
    if(!connected) data.note=connectionHint
    else if(notes[data.jobState]) data.note=notes[data.jobState]
    return {data,channel:s.channel,probe:s.probe,receipt:s.receipt}
  }
  function live(){
    const s=readStatus()
    if(!s.data.connected)throw Error(connectionHint)
    return s
  }
  function locked(fn){
    const lock=path.join(base,'queue.lock')
    let handle
    try{ handle=fs.openSync(lock,'wx',0o600) }
    catch {throw Error('另一个进程正在写入任务。若反复出现，请先关闭本工具的所有进程，再检查 runtime/queue.lock。')}
    try{return fn()}finally{fs.closeSync(handle);fs.unlinkSync(lock)}
  }
  async function awaitReceipt(ch,field,id,abort){
    const deadline=Date.now()+waitMs
    do{
      if(abort?.aborted) break
      await sleep(220)
      let r
      try{r=readStatus()}catch{continue}
      if(ch!==r.channel||!r.data.connected) break
      if(r[field]===id && (field==='probe'||r.data.jobState!=='submitting')) return r.data
    }while(Date.now()<deadline)
    return null
  }
  async function call(name,args={},signal){
    if(!args||typeof args!=='object'||Array.isArray(args)) throw Error('参数必须为对象。')
    const fields={muse_status:[],muse_check:[],muse_draft:['prompt'],muse_generate:['prompt'],muse_download:['job_id']}
    if(!Object.hasOwn(fields,name)||Object.keys(args).some(k=>!fields[name].includes(k)))throw Error('未知工具或多余参数。')
    if(name==='muse_status') return readStatus().data
    if(name==='muse_check'){
      const {channel}=live(), id=randomUUID()
      write('probe',{id,channel})
      const reply=await awaitReceipt(channel,'probe',id,signal)
      if(!reply) throw Error('后台未及时响应。点开 Chrome 扩展检查本机服务是否连接。')
      return {...reply,roundTrip:true,note:'后台通信正常。请按 state 判断输入框是否就绪。本次未向 Muse 发送消息。'}
    }
    const request=locked(()=>{
      const {data,channel,receipt}=live()
      const previous=read('request')
      const now=Date.now()
      if(previous.channel===channel && previous.id && previous.id!==receipt && now-previous.createdAt<300000)
        throw Error('有任务尚未回执，请查询 muse_status 并核对面板，勿重复提交。')
      if(data.jobState==='submitting'||data.jobState==='downloading')throw Error('上一操作尚未完成。')
      const id=randomUUID()
      const req={channel,id,createdAt:now}
      if(name==='muse_download'){
        if(!uuid(args.job_id)||args.job_id!==data.jobId||data.jobState!=='video_ready')throw Error('没有与该任务编号对应的可下载视频。')
        if(!data.downloads)throw Error('请先在助手中启用下载权限。')
        Object.assign(req,{action:'download',jobId:data.jobId})
      } else {
        if(typeof args.prompt!=='string'||!args.prompt.trim()||args.prompt.length>10000)throw Error('请输入 1 至 10000 字符的视频描述。')
        if(name==='muse_generate'){
          if(!data.direct)throw Error('请在助手中开启对话直发，或先使用 muse_draft。')
          if(data.state!=='ready')throw Error('输入框未就绪，当前状态 '+data.state+'。未提交。')
          if(['sent_click','uncertain','review'].includes(data.jobState))
            throw Error('请先在助手中核对并结束跟踪上一条任务。未提交新任务。')
        }
        const action=name==='muse_generate'?'generate':'draft'
        Object.assign(req,{action,jobId:id,prompt:args.prompt.trim()})
      }
      write('request',req)
      return req
    })
    const data=await awaitReceipt(request.channel,'receipt',request.id,signal)
    if(!data)return {receipt:false,jobId:request.jobId,note:'已写入本机，尚未确认。任务五分钟内仍可能执行。查询 muse_status，勿再次发送。'}
    if(request.action==='draft')return {...data,receipt:true,draftId:request.id,note:'草稿已到助手面板。本次未向 Muse 发送。'}
    return {...data,receipt:true}
  }
  return {call}
}
module.exports={createBridge}
