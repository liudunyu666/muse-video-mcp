'use strict'
importScripts('muse.js')

const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s)
const prefs={target:'',directAt:0,auto:false}
let config,port=null,channel='',ackNo=0,connected=false,linkError='',lastAck=0
let page={state:'unbound'},choices=[],downloads=false,receipt='',probe='',draft='',detail=''
let job={jobId:'',jobState:'idle'},watch=null,downloadId=null
const waiting=new Map()
function canonical(text){
  try{
    const u=new URL(text)
    const id=u.pathname.match(/^\/thread\/([^/]+)\/?$/)?.[1]
    if(u.origin==='https://muse.ai'&&!u.username&&!u.password&&uuid(id))return u.origin+'/thread/'+id
  }catch{}
  return ''
}
async function tabs(){
  const all=await chrome.tabs.query({url:'https://muse.ai/*'})
  return all.filter(t=>!t.incognito)
}
async function run(tabId,action,text='',key=''){
  const [r]=await chrome.scripting.executeScript({target:{tabId},func:musePage,args:[action,prefs.target,text,key]})
  if(!r?.result||r.result.error)throw Error(r?.result?.error||'无法核对页面，请检查 Muse。')
  return r.result
}
async function store(){await chrome.storage.local.set({prefs:{...prefs},job:{...job}})}
async function inspect(){
  const all=await tabs()
  const groups=new Map()
  for(const t of all){
    const url=canonical(t.url)
    if(!url)continue
    if(!groups.has(url))groups.set(url,[])
    groups.get(url).push(t)
  }
  choices=Array.from(groups,([url,group])=>({url,count:group.length,title:(group[0].title||'Muse').slice(0,54)}))
  if(!prefs.target){
    if(groups.size>1)return {state:'choose'}
    if(groups.size===0)return {state:all.length?'login':'unbound'}
    prefs.target=choices[0].url
    prefs.directAt=0
    await store()
  }
  const group=groups.get(prefs.target)||[]
  if(group.length!==1)return {state:group.length?'duplicate':all.length&&!groups.size?'login':'closed'}
  const t=group[0]
  if(t.status==='loading'||t.discarded)return {state:'loading'}
  try{
    const info=await run(t.id,'inspect')
    if(info.occupied&&info.state==='ready')info.state='occupied'
    return {...info,tabId:t.id}
  }catch{return {state:'error'}}
}
function view(){
  return {connected,linkError,lastAck,roundTrip:!!probe&&connected,state:page.state,choices,target:prefs.target,direct:!!prefs.directAt,
    downloads,auto:prefs.auto,jobId:job.jobId,jobState:job.jobState,draft,detail}
}
function post(){
  if(!port||!channel)return Promise.reject(Error('未连接本机服务。'))
  const seq=++ackNo
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{waiting.delete(seq);reject(Error('本机服务确认超时。'))},4000)
    waiting.set(seq,ok=>{clearTimeout(timer);ok?resolve():reject(Error('本机连接已断开。'))})
    try{
      port.postMessage({type:'status',channel,seq,state:page.state,...job,
        direct:!!prefs.directAt,downloads,autoDownload:downloads&&prefs.auto,probe,receipt})
    }catch{waiting.get(seq)?.(false);waiting.delete(seq)}
  })
}
function drop(p,reason){
  if(port!==p)return
  port=null
  connected=false
  channel=receipt=probe=''
  linkError=reason||'本机服务断开，请检查安装后重连。'
  for(const finish of waiting.values())finish(false)
  waiting.clear()
  try{p.disconnect()}catch{}
  if(prefs.target||!linkError.includes('另一个'))setTimeout(connect,6000)
}
let serial=Promise.resolve()
function queue(fn){
  const next=serial.then(fn)
  serial=next.catch(e=>{detail=e.message})
  return next
}
function connect(){
  if(port||!config)return
  if(chrome.runtime.id!==config.id){linkError='扩展标识不匹配，请重新加载安装程序生成的目录。';return}
  let p
  try{p=chrome.runtime.connectNative(config.name)}catch(e){linkError=e.message;return}
  port=p
  p.onDisconnect.addListener(()=>{
    const msg=chrome.runtime.lastError?.message
    drop(p,msg||'本机服务连接已关闭。')
  })
  p.onMessage.addListener(m=>{
    if(port!==p)return
    if(m.type==='busy'){drop(p,'另一个 Chrome 用户正在使用这份安装，请只保留一个。');return}
    if(m.type==='hello'){
      if(!uuid(m.channel)||m.installId!==config.installId||channel){drop(p,'安装标识不一致。');return}
      channel=m.channel
      queue(refresh)
      return
    }
    if(!channel||m.channel!==channel)return
    if(m.type==='ack'){
      if(!waiting.has(m.seq))return
      connected=true
      linkError=''
      lastAck=Date.now()
      waiting.get(m.seq)(true)
      waiting.delete(m.seq)
      return
    }
    queue(async()=>{
      if(p!==port||m.channel!==channel)return
      if(m.type==='probe'&&uuid(m.id)){probe=m.id;await refresh()}
      if(m.type==='request')await processRequest(m.request)
    })
  })
}
async function publish(){
  const p=port
  if(!p||!channel)return
  try{await post()}catch(e){drop(p,e.message);throw e}
}
async function state(code,message=''){
  job.jobState=code
  detail=message
  await store()
}
function sameDoc(info){
  return watch&&info.doc===watch.doc&&info.tabId===watch.tabId&&watch.old.every(id=>info.media.includes(id))
}
async function saveVideo(){
  if(job.jobState!=='video_ready'||!watch?.item||!downloads)return
  try{
    const snap=await inspect()
    if(!sameDoc(snap)||!snap.media.includes(watch.item))throw Error('结果已改变，请在 Muse 中核对。')
    if(!await chrome.permissions.contains({permissions:['downloads']}))throw Error('下载权限已关闭。')
    const item=await run(watch.tabId,'download','',watch.item)
    if(item.blob){await state('browser_requested');return}
    const url=new URL(item.url)
    if(url.protocol!=='https:'||url.username||url.password)throw Error('请在 Muse 内保存。')
    const ext=url.pathname.match(/\.(mp4|mov|m4v|webm)$/i)?.[1]||'mp4'
    downloadId=await chrome.downloads.download({url:url.href,filename:'Muse/'+job.jobId+'.'+ext,conflictAction:'uniquify'})
    await state('downloading')
  }catch(e){await state('download_failed',e.message)}
}
async function track(){
  if(job.jobState==='downloading'&&downloadId!=null){
    if(!downloads){await state('review');return}
    const [result]=await chrome.downloads.search({id:downloadId})
    if(!result||result.state==='interrupted')await state('download_failed')
    if(result?.state==='complete')await state('downloaded')
  }
  if(!watch||job.jobState!=='sent_click')return
  if(!sameDoc(page)||Date.now()-watch.start>3600000){await state('review');return}
  const added=page.media.filter(k=>!watch.old.includes(k))
  if(added.length>1){await state('review');return}
  if(added.length===1&&watch.pending===added[0]&&page.media.at(-1)===added[0]){
    watch.item=added[0]
    await state('video_ready')
    if(prefs.auto&&downloads&&page.playable?.includes(watch.item))await saveVideo()
  }else watch.pending=added[0]
}
async function processRequest(req){
  if(!req||!channel||channel!==req.channel||!uuid(req.id)||receipt===req.id||
    !Number.isSafeInteger(req.createdAt)||!['draft','generate','download'].includes(req.action))return
  if(req.createdAt>Date.now()||Date.now()-req.createdAt>300000)return
  if(req.action==='download'){
    if(job.jobId!==req.jobId||job.jobState!=='video_ready')return
    receipt=req.id
    await saveVideo()
    return publish()
  }
  if(req.jobId!==req.id||typeof req.prompt!=='string'||!req.prompt.trim()||req.prompt.length>10000)return
  if(req.action==='draft'){
    receipt=req.id
    draft=req.prompt
    if(job.jobState==='idle')await state('draft_ready')
    return publish()
  }
  if(['sent_click','submitting','uncertain','review','downloading'].includes(job.jobState))return
  if(job.jobId===req.id)return
  const oldDoc=page.doc
  page=await inspect()
  if(req.channel!==channel)return
  watch=null
  downloadId=null
  receipt=req.id
  job={jobId:req.id,jobState:'blocked'}
  if(!prefs.directAt||prefs.directAt>=req.createdAt||page.state!=='ready'||!oldDoc||page.doc!==oldDoc){
    await state('blocked')
    return publish()
  }
  draft=req.prompt
  // Persist the intent and await native acknowledgement before touching the page.
  await state('submitting')
  try{await post()}catch(e){await state('blocked','本地回执失败，未发送。');return}
  try{
    const snap=await inspect()
    if(snap.doc!==oldDoc||snap.tabId!==page.tabId||snap.state!=='ready'||channel!==req.channel||
      Date.now()-req.createdAt>300000){await state('blocked');return}
    const prompt='请根据下面的描述生成一条视频，在当前会话返回成片或下载链接。仅使用现有额度，不额外付费、不发布、不创建定时任务。如额度不足请停止并说明。\n\n'+draft
    const result=await run(snap.tabId,'direct',prompt,snap.doc)
    if(!result.clicked||!result.cleared){await state('uncertain');return}
    watch={start:Date.now(),doc:snap.doc,tabId:snap.tabId,old:snap.media}
    await state('sent_click')
  }catch(e){await state('uncertain',e.message)}
  finally{await publish()}
}
async function refresh(){
  downloads=await chrome.permissions.contains({permissions:['downloads']})
  if(!downloads)prefs.auto=false
  page=await inspect()
  await track()
  await publish()
}
async function action(m){
  if(m.type==='view')return view()
  if(m.type==='retry'){if(!port)connect();await refresh();return view()}
  if(m.type==='select'){
    if(['submitting','sent_click','downloading','uncertain','review'].includes(job.jobState))throw Error('请先核对最近任务并结束跟踪。')
    const url=canonical(m.url)
    if(!url||!(await tabs()).some(t=>canonical(t.url)===url))throw Error('会话已经关闭。')
    if(url!==prefs.target){
      prefs.target=url
      prefs.directAt=0
      prefs.auto=false
      watch=downloadId=null
      job={jobId:'',jobState:'idle'}
      draft=detail=''
      await store()
    }
  }
  if(m.type==='direct'){
    page=await inspect()
    if(m.enable===true&&(!connected||page.state!=='ready'||prefs.target!==m.target))throw Error('请先确认会话已就绪。')
    prefs.directAt=m.enable===true?Date.now():0
    await store()
  }
  if(m.type==='auto'){
    prefs.auto=m.enable===true&&await chrome.permissions.contains({permissions:['downloads']})
    await store()
  }
  if(m.type==='finish'&&['sent_click','uncertain','review','video_ready'].includes(job.jobState)){
    watch=null
    job={jobId:'',jobState:'idle'}
    detail=draft=''
    await store()
  }
  if(m.type==='download')await saveVideo()
  if(m.type==='open'){
    const match=(await tabs()).find(t=>prefs.target&&canonical(t.url)===prefs.target)
    if(match){
      await chrome.tabs.update(match.id,{active:true})
      await chrome.windows.update(match.windowId,{focused:true})
    }else await chrome.tabs.create({url:prefs.target||'https://muse.ai/'})
  }
  await refresh()
  return view()
}
async function openPanel(){
  const url=chrome.runtime.getURL('panel.html')
  const [tab]=await chrome.runtime.getContexts({contextTypes:['TAB'],documentUrls:[url]})
  if(tab){
    await chrome.tabs.update(tab.tabId,{active:true})
    await chrome.windows.update(tab.windowId,{focused:true})
  }else await chrome.tabs.create({url})
}
chrome.action.onClicked.addListener(openPanel)
chrome.runtime.onInstalled.addListener(event=>{if(event.reason==='install')openPanel()})
chrome.runtime.onStartup.addListener(()=>{connect()})
chrome.alarms.onAlarm.addListener(a=>{if(a.name==='muse-reconnect'&&!port)connect()})
chrome.runtime.onMessage.addListener((m,sender,respond)=>{
  if(sender.id!==chrome.runtime.id||sender.url!==chrome.runtime.getURL('panel.html'))return false
  queue(()=>action(m)).then(respond,e=>respond({error:e.message}))
  return true
})
async function boot(){
  const local=await chrome.storage.local.get(['prefs','job'])
  if(local.prefs&&canonical(local.prefs.target)){
    prefs.target=canonical(local.prefs.target)
    prefs.directAt=Number.isSafeInteger(local.prefs.directAt)?local.prefs.directAt:0
    prefs.auto=local.prefs.auto===true
  }
  if(uuid(local.job?.jobId)){
    job=local.job
    if(['sent_click','submitting','video_ready','downloading'].includes(job.jobState))await state('review')
  }
  config=await (await fetch('instance.json',{cache:'no-store'})).json()
  if(!uuid(config.installId)||config.name!=='io.github.muse_video_mcp.'+chrome.runtime.id)throw Error('安装标识错误。')
  await chrome.alarms.create('muse-reconnect',{periodInMinutes:1})
  connect()
  let pending=false
  setInterval(()=>{
    if(pending||!port||!channel)return
    pending=true
    queue(refresh).catch(()=>{}).finally(()=>{pending=false})
  },4500)
}
queue(boot).catch(()=>{linkError='请运行安装程序后，加载 runtime/extension。'})
