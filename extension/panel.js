'use strict'
const $=id=>document.getElementById(id)
const labels={
  unbound:'请打开一个 Muse 会话',choose:'有多个会话，请在下方选择',closed:'已绑定的会话已关闭',
  duplicate:'同一会话有多个标签页，请只保留一个',loading:'等待网页加载',login:'请检查登录状态并进入一个会话',
  missing:'无法识别输入框，请检查登录或页面加载情况',dialog:'请处理 Muse 弹窗',occupied:'请先处理已有草稿',
  multiple:'检测到多个输入框，请检查页面',error:'请检查 Muse 网页访问权限',ready:'会话输入框已就绪'
}
const phases={
  idle:'等待来自 Codex 的任务。',draft_ready:'草稿已到达，未发送。',submitting:'正在提交，请勿重复操作。',
  sent_click:'已点击发送，等待新视频。请在 Muse 核对是否受理。',
  uncertain:'提交结果不明，请先检查 Muse。',blocked:'提交已暂停，请核对会话和直发设置。',
  video_ready:'发现一个新视频，请核对内容。',review:'任务跟踪中断或结果不唯一，请在 Muse 中核对。',
  downloading:'正在下载…',downloaded:'Chrome 已完成下载，请查看下载目录中的 Muse 文件夹。',
  browser_requested:'已请求保存临时视频，请检查 Chrome 下载记录。',download_failed:'下载失败，请使用网页上的下载按钮。'
}
let current=null, prevChoices='', busy=false
function warn(msg=''){$('banner').hidden=!msg;$('banner').textContent=msg}
function light(id,msg,ok){$(id).textContent=msg;$(id).dataset.ok=String(!!ok)}
function draw(s){
  current=s
  light('link',s.connected?(s.roundTrip?'本机通信自检通过':'正在自检'):'本机服务未连接',s.roundTrip)
  light('state',labels[s.state]||'检查中',s.state==='ready')
  $('hint').textContent=s.linkError||(!s.connected?'请确认已运行 node setup.cjs 并加载 runtime/extension。':
    s.state==='ready'?'后台已完成本机通信和输入框检查。可在 Codex 调用 muse_check 验证整个连接。':'会话就绪后会自动更新，无需粘贴网址。')
  const currentTab=s.choices.find(t=>t.url===s.target)
  const suffix=s.target.split('/').pop().slice(0,8)
  $('target').textContent=currentTab?currentTab.title+'  ·  '+suffix:s.target?'已绑定会话 '+suffix+'。可重新打开或切换。':'请登录后打开一个 Muse 会话。'
  $('visit').textContent=s.target?'打开会话 ↗':'打开 Muse ↗'
  $('selector').hidden=!s.choices.length||(s.choices.length===1&&!!currentTab)
  const version=JSON.stringify([s.choices,s.target])
  if(version!==prevChoices){
    prevChoices=version
    const menu=$('threads')
    menu.replaceChildren(new Option('选择已打开的会话',''))
    for(const t of s.choices)menu.add(new Option(t.title+' · '+t.url.split('/').pop().slice(0,8),t.url))
    menu.value=currentTab?s.target:''
  }
  $('direct').disabled=!s.direct&&(!s.connected||s.state!=='ready')
  $('direct').setAttribute('aria-checked',String(s.direct))
  $('direct').textContent=s.direct?'直发已开启 · 关闭':'开启直发'
  $('downloads').checked=s.downloads
  $('auto').checked=s.auto
  $('auto').disabled=!s.downloads
  $('progress').textContent=(phases[s.jobState]||'请在 Muse 核对结果。')+(s.detail?' '+s.detail:'')
  $('finish').hidden=!['sent_click','uncertain','review','video_ready'].includes(s.jobState)
  $('save').hidden=s.jobState!=='video_ready'||!s.downloads
  if($('draft').value!==s.draft){
    $('draft').value=s.draft
    $('preview').open=!!s.draft
  }
}
async function request(type,params={}){
  if(busy)return
  busy=true
  try{
    if(type!=='view')warn()
    const data=await chrome.runtime.sendMessage({type,...params})
    if(data.error)throw Error(data.error)
    draw(data)
  }catch(e){warn(e.message||'后台没有响应，请在 Chrome 扩展页重新加载。')}
  finally{busy=false}
}
$('visit').onclick=()=>request('open')
$('retry').onclick=()=>request('retry')
$('select').onclick=()=>{
  const url=$('threads').value
  if(!url)return warn('请先选择要使用的会话。')
  request('select',{url})
}
$('direct').onclick=()=>request('direct',{target:current.target,enable:!current.direct})
$('downloads').onchange=async()=>{
  try{
    if($('downloads').checked){
      if(!await chrome.permissions.request({permissions:['downloads']}))throw Error('未授予下载权限。')
    }else await chrome.permissions.remove({permissions:['downloads']})
    await request('retry')
  }catch(e){warn(e.message);await request('view')}
}
$('auto').onchange=()=>request('auto',{enable:$('auto').checked})
$('finish').onclick=()=>{if(confirm('结束跟踪不会取消已经提交的任务。确认结束？'))request('finish')}
$('save').onclick=()=>request('download')
request('view')
setInterval(()=>request('view'),1800)
