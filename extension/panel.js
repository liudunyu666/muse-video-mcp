'use strict'
const $=id=>document.getElementById(id)
const uuid=s=>typeof s==='string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s)
const get=async path=>{
  const r=await fetch(path,{cache:'no-store'})
  if(!r.ok)throw Error('本机运行文件不全，请重新运行安装程序。')
  return r.json()
}
const labels={
  unbound:'等待绑定',closed:'请打开绑定的 Muse 会话',duplicate:'同一会话打开了多次，请只保留一个标签页',
  missing:'未找到输入框，请先登录并等待页面加载',dialog:'请先处理 Muse 页面上的弹窗',
  multiple:'发现多个输入框，已暂停操作',occupied:'输入框中已有文字，请先处理草稿',
  ready:'会话已就绪',error:'无法读取页面，请检查 Muse 网站权限或刷新页面'
}
const phases={
  idle:'保持面板打开。在 Codex 里说「只检查 Muse 连接，不发送消息」。',
  draft_ready:'草稿已收到，未发送。',submitting:'正在向 Muse 提交，请勿重复操作。',
  sent_click:'已点击发送，等待视频。请在 Muse 中查看是否需要批准。',
  uncertain:'没有确认提交结果，请在 Muse 中核对。助手不会重发。',
  blocked:'未提交。请检查当前连接、开关与输入框。',expired:'本地请求已超过五分钟，未执行。',
  video_ready:'检测到一个新增视频，请核对内容。',review:'无法判断视频是否属于本次任务，请在 Muse 中核对。',
  downloading:'已发起下载…',downloaded:'下载已完成，请查看下载目录中的 Muse 文件夹。',
  download_failed:'下载失败，请使用 Muse 页面上的下载按钮。',browser_requested:'已请求浏览器保存视频，请查看下载记录。'
}
let instance, target='', statusHandle=null,channel='',directAt=0, snapshot={state:'unbound'}
let locked=false, lastWrite=0, previous='', receipt='',probe='',jobId='',jobState='idle',watch=null
let downloadId=null,downloadListener=false
function canonical(input){
  try{
    const u=new URL(input.trim())
    const id=u.pathname.match(/^\/thread\/([^/]+)\/?$/)?.[1]
    if(u.origin==='https://muse.ai' && !u.username && !u.password && uuid(id))return u.origin+'/thread/'+id
  }catch{}
  return ''
}
function warn(msg=''){ $('banner').hidden=!msg; $('banner').textContent=msg }
function readyLabel(id,text,ok){$(id).textContent=text;$(id).dataset.ok=String(!!ok)}
function paint(){
  const linked=!!statusHandle
  $('bind').textContent=target?'解除绑定':'绑定会话'
  $('url').disabled=!!target
  $('connect').disabled=!target
  $('connect').textContent=linked?'断开连接':'选择 status.json'
  $('direct').disabled=!linked||jobState==='submitting'
  $('direct').setAttribute('aria-checked',String(!!directAt))
  $('direct').textContent=directAt?'已开启':'已关闭'
  $('visit').textContent=target?'打开会话 ↗':'打开 Muse ↗'
  readyLabel('state',labels[snapshot.state]||labels.error,snapshot.state==='ready')
  readyLabel('sync',linked?(probe?'连接自检通过':'已连接本机状态文件'):'等待选择文件',linked)
  $('progress').textContent=phases[jobState]||phases.review
  $('finish').hidden=!['uncertain','review','sent_click','video_ready'].includes(jobState)
  $('save').hidden=jobState!=='video_ready'||!$('downloads').checked
  $('auto').disabled=!$('downloads').checked
}
async function tabs(){
  const list=await chrome.tabs.query({url:'https://muse.ai/*'})
  return list.filter(t=>target && canonical(t.url||'')===target)
}
async function run(tabId,action,text='',key=''){
  const [r]=await chrome.scripting.executeScript({target:{tabId},func:musePage,args:[action,target,text,key]})
  if(!r?.result||r.result.error)throw Error(r?.result?.error||'请检查 Muse 页面。')
  return r.result
}
async function inspect(){
  if(!target)return {state:'unbound'}
  try{
    const list=await tabs()
    if(list.length!==1)return {state:list.length?'duplicate':'closed'}
    const info=await run(list[0].id,'inspect')
    if(info.occupied&&info.state==='ready')info.state='occupied'
    return {tabId:list[0].id,...info}
  }catch{return {state:'error'}}
}
async function validate(file){
  if(file.name!=='status.json')throw Error('请选择本次安装的 status.json 文件。')
  const f=await file.getFile()
  if(f.size>4096)throw Error('状态文件不匹配。')
  const data=JSON.parse(await f.text())
  if(data.version!==1||data.installId!==instance.installId)throw Error('这个文件来自其他安装，请复制本页显示的路径。')
}
async function publish(disconnect=false){
  if(!statusHandle)return
  const data={version:1,installId:instance.installId,channel,state:disconnect?'disconnected':snapshot.state,
    direct:!disconnect&&!!directAt,downloads:$('downloads').checked,autoDownload:$('auto').checked,
    jobId,jobState,receipt,probe}
  const key=JSON.stringify(data)
  if(key===previous&&Date.now()-lastWrite<15000)return
  await validate(statusHandle)
  const out=await statusHandle.createWritable()
  try{
    await out.write(JSON.stringify({...data,updatedAt:Date.now()},null,2))
    await out.close()
  }catch(e){await out.abort().catch(()=>{});throw e}
  lastWrite=Date.now()
  previous=key
}
function reset(){
  statusHandle=null
  directAt=0
  previous=channel=probe=receipt=jobId=''
  jobState='idle'
  downloadId=watch=null
  $('draft').value=''
  $('preview').open=false
}
async function exclusive(work){
  if(locked)return
  locked=true
  try{await work()}catch(e){warn(e.message)}finally{locked=false;paint()}
}
async function operate(work){
  if(locked){warn('助手正在检查任务，请稍后再点。');return}
  await exclusive(async()=>{
    warn()
    await work()
    try{await publish()}catch(e){reset();throw Error('同步中断，请重新选择状态文件。'+e.message)}
  })
}
function mayRead(req){
  const now=Date.now()
  return req && channel && req.channel===channel && uuid(req.id) && req.id!==receipt &&
    Number.isSafeInteger(req.createdAt)&&req.createdAt<=now&&['draft','generate','download'].includes(req.action)
}
function acceptPrompt(req){
  return typeof req.prompt==='string' && req.prompt.trim().length>0 && req.prompt.length<=10000
}
function watchable(info){
  return watch&&info.tabId===watch.tabId&&info.doc===watch.doc&&
    watch.old.every(k=>info.media.includes(k))
}
function attachDownloads(){
  if(downloadListener||!chrome.downloads?.onChanged)return
  chrome.downloads.onChanged.addListener(e=>{
    if(e.id!==downloadId||!e.state)return
    if(e.state.current==='complete'||e.state.current==='interrupted'){
      jobState=e.state.current==='complete'?'downloaded':'download_failed'
      downloadId=null
      paint()
    }
  })
  downloadListener=true
}
async function download(){
  if(jobState!=='video_ready'||!watch?.item||!$('downloads').checked)return
  try{
    const snap=await inspect()
    if(!watchable(snap)||!snap.media.includes(watch.item))throw Error('画面已变化。')
    if(!await chrome.permissions.contains({permissions:['downloads']}))throw Error('下载权限已关闭。')
    const item=await run(watch.tabId,'download','',watch.item)
    if(item.blob){jobState='browser_requested';return}
    const u=new URL(item.url)
    if(u.protocol!=='https:'||u.username||u.password)throw Error('请选择页面上的原生下载按钮。')
    attachDownloads()
    const ext=u.pathname.match(/\.(mp4|mov|m4v|webm)$/i)?.[1]||'mp4'
    downloadId=await chrome.downloads.download({url:u.href,filename:'Muse/'+jobId+'.'+ext,conflictAction:'uniquify'})
    jobState='downloading'
    const [info]=await chrome.downloads.search({id:downloadId})
    if(info?.state==='complete')jobState='downloaded'
    if(info?.state==='interrupted')jobState='download_failed'
  }catch(e){jobState='download_failed';warn(e.message)}
}
async function processJob(req){
  if(!mayRead(req))return
  receipt=req.id
  if(req.action==='download'){
    if(req.jobId===jobId && Date.now()-req.createdAt<=300000)await download()
    return
  }
  if(!acceptPrompt(req)||req.jobId!==req.id)return
  if(req.action==='draft'){
    if(Date.now()-req.createdAt<=300000){
      $('draft').value=req.prompt
      $('preview').open=true
      if(!watch)jobState='draft_ready'
    }
    return
  }
  if(['submitting','downloading','uncertain','review','sent_click'].includes(jobState))return
  watch=null
  downloadId=null
  jobId=req.id
  if(Date.now()-req.createdAt>300000){jobState='expired';return}
  if(!directAt||req.createdAt<=directAt||snapshot.state!=='ready'){jobState='blocked';return}
  const snap=await inspect()
  const latest=await get('request.json')
  if(snap.state!=='ready'||snap.tabId!==snapshot.tabId||snap.doc!==snapshot.doc||
    JSON.stringify(req)!==JSON.stringify(latest)||Date.now()-req.createdAt>300000){
    jobState='blocked'
    return
  }
  const text='请根据下面的描述生成一条视频，在当前会话返回成片或下载链接。仅使用现有额度，不额外付费、不发布、不创建定时任务。如额度不足请停止并说明。\n\n'+req.prompt
  $('draft').value=req.prompt
  jobState='submitting'
  paint()
  // Record receipt before touching the composer. Never replay a possibly submitted job.
  await publish()
  try{
    const r=await run(snap.tabId,'direct',text,snap.doc)
    if(!r.clicked||!r.cleared){jobState='uncertain';return}
    jobState='sent_click'
    watch={start:Date.now(),tabId:snap.tabId,doc:snap.doc,old:snap.media}
  }catch(e){jobState='uncertain';warn(e.message)}
}
async function track(){
  if(!watch||jobState!=='sent_click')return
  if(!watchable(snapshot)||Date.now()-watch.start>3600000){jobState='review';return}
  const added=snapshot.media.filter(k=>!watch.old.includes(k))
  if(added.length>1){jobState='review';return}
  if(added.length===1&&watch.pending===added[0]&&snapshot.media.at(-1)===added[0]){
    watch.item=added[0]
    jobState='video_ready'
    if($('auto').checked&&snapshot.playable?.includes(watch.item))await download()
  }else watch.pending=added[0]
}
async function tick(){
  await exclusive(async()=>{
    snapshot=await inspect()
    if(!statusHandle)return
    try{
      const check=await get('probe.json')
      if(check.channel===channel&&uuid(check.id))probe=check.id
      await track()
      await processJob(await get('request.json'))
      await publish()
    }catch(e){reset();throw Error('连接已暂停，请确认文件权限并重新连接。'+e.message)}
  })
}
function wire(){
  $('bind').onclick=()=>operate(async()=>{
    if(target){
      await publish(true)
      reset()
      target=''
      localStorage.removeItem('target')
      $('url').value=''
      snapshot={state:'unbound'}
    }else{
      const url=canonical($('url').value)
      if(!url)throw Error('请粘贴有效的 https://muse.ai/thread/… 会话地址。')
      target=url
      $('url').value=target
      localStorage.setItem('target',target)
      snapshot=await inspect()
    }
  })
  $('visit').onclick=async()=>{
    const [tab]=target?await tabs():[]
    if(!tab)return chrome.tabs.create({url:target||'https://muse.ai/'})
    await chrome.tabs.update(tab.id,{active:true})
    await chrome.windows.update(tab.windowId,{focused:true})
  }
  $('copy').onclick=async()=>{
    try{await navigator.clipboard.writeText(instance.statusPath);$('copy').textContent='已复制'}
    catch{warn('请手动复制文件路径。')}
  }
  $('connect').onclick=()=>operate(async()=>{
    if(statusHandle){
      await publish(true)
      reset()
      return
    }
    if(!target)return
    try{
      const [handle]=await window.showOpenFilePicker({id:'muse-status',multiple:false,types:[{description:'状态文件',accept:{'application/json':['.json']}}]})
      await validate(handle)
      if(await handle.requestPermission({mode:'readwrite'})!=='granted')throw Error('需要该文件的写入权限。')
      statusHandle=handle
      channel=crypto.randomUUID()
      snapshot=await inspect()
    }catch(e){if(e.name!=='AbortError')throw e}
  })
  $('direct').onclick=()=>operate(async()=>{
    if(!statusHandle)return
    if(!directAt&&snapshot.state!=='ready')throw Error('请先让会话处于就绪状态。')
    directAt=directAt?0:Date.now()
  })
  $('downloads').onchange=async()=>{
    if($('downloads').checked){
      try{
        if(!await chrome.permissions.request({permissions:['downloads']}))throw Error('未授予下载权限。')
        attachDownloads()
      }catch(e){$('downloads').checked=false;warn(e.message)}
    }else{
      $('auto').checked=false
      await chrome.permissions.remove({permissions:['downloads']}).catch(()=>{})
    }
    paint()
  }
  $('finish').onclick=()=>operate(async()=>{
    if(!confirm('结束本次结果跟踪？这不会取消 Muse 已收到的任务。'))return
    watch=null
    jobState='idle'
    jobId=''
  })
  $('save').onclick=()=>operate(download)
}
async function start(){
  instance=await get('instance.json')
  if(!uuid(instance.installId))throw Error('请选择安装程序生成的 runtime/extension 目录。')
  $('file').textContent=instance.statusPath
  target=canonical(localStorage.getItem('target')||'')
  $('url').value=target
  wire()
  paint()
  await tick()
  setInterval(tick,2500)
}
navigator.locks.request('muse-panel',{ifAvailable:true},async lock=>{
  if(!lock){
    warn('另一个助手面板正在运行，请保留一个面板。')
    document.querySelectorAll('button,input').forEach(e=>{e.disabled=true})
    return
  }
  await start()
  await new Promise(()=>{})
}).catch(()=>warn('请先运行安装程序，在 Chrome 中加载 runtime/extension 目录。'))
