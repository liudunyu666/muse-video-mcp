'use strict'
// MCP stdio server. stdout is reserved for one JSON-RPC message per line.
const readline=require('node:readline')
const {createBridge}=require('./bridge.cjs')
const pkg=require('./package.json')
const bridge=createBridge()
const prompt={type:'string',minLength:1,maxLength:10000,description:'一条视频的完整画面描述、时长、画幅和镜头要求。'}
function tool(name,description,properties={},readOnly=false,external=false){
  return {name,description,
    inputSchema:{type:'object',properties,required:Object.keys(properties),additionalProperties:false},
    annotations:{readOnlyHint:readOnly,openWorldHint:external,destructiveHint:false,idempotentHint:readOnly}}
}
const tools=[
  tool('muse_status','读取本机面板最后同步的输入框、直发、下载和最近任务状态。失联时记录可能过期。',{},true),
  tool('muse_check','检查与本机 Chrome 扩展的双向通信。只写本地检测编号，不点击发送，不生成视频。'),
  tool('muse_draft','将文字作为草稿送到本机面板预览，不发送给 Muse。适合用户只要提示词时。',{prompt}),
  tool('muse_generate','仅在用户明确要求用本人 Muse 账号生成视频时调用。向指定会话提交一次，可能消耗额度。先检查状态。没有回执或提交不明时禁止自动重复发送。点击发送不等于生成成功。',{prompt},false,true),
  tool('muse_download','用户要求保存视频时，下载当前任务对应的唯一新增视频到本人电脑。需要助手已允许下载且 jobState 为 video_ready。',{job_id:{type:'string',description:'muse_status 返回的完整 jobId'}},false,true)
]
const versions=['2025-11-25','2025-06-18','2025-03-26','2024-11-05']
const running=new Map()
let phase=0
function emit(msg){process.stdout.write(JSON.stringify({jsonrpc:'2.0',...msg})+'\n')}
function error(id,code,message){emit({id,error:{code,message}})}
function content(value,isError=false){return {content:[{type:'text',text:typeof value==='string'?value:JSON.stringify(value)}],isError}}
async function handle(line){
  let msg
  try{msg=JSON.parse(line)}catch{return error(null,-32700,'Parse error')}
  if(!msg||msg.jsonrpc!=='2.0'||typeof msg.method!=='string')return error(null,-32600,'Invalid request')
  const {id,method,params={}}=msg
  const respond=result=>emit({id,result})
  if(id===undefined){
    if(method==='notifications/initialized'&&phase===1)phase=2
    if(method==='notifications/cancelled')running.get(params?.requestId)?.abort()
    return
  }
  if(typeof id!=='string'&&!Number.isSafeInteger(id))return error(null,-32600,'Invalid request id')
  if(method==='ping')return respond({})
  if(method==='initialize'){
    if(phase!==0||typeof params?.protocolVersion!=='string')return error(id,-32602,'Invalid initialization')
    phase=1
    return respond({protocolVersion:versions.includes(params.protocolVersion)?params.protocolVersion:versions[0],
      capabilities:{tools:{listChanged:false}},serverInfo:{name:pkg.name,version:pkg.version},
      instructions:'只在用户要求使用 Muse 时操作。先查连接。muse_check 不会提交，muse_generate 可能消耗额度。不要在超时后重复发送。'})
  }
  if(phase!==2)return error(id,-32002,'Server not initialized')
  if(method==='tools/list')return respond({tools})
  if(method!=='tools/call')return error(id,-32601,'Method not found')
  if(!tools.some(t=>t.name===params?.name)||running.has(id))return error(id,-32602,'Invalid tool or duplicate id')
  const controller=new AbortController()
  running.set(id,controller)
  try{
    const result=await bridge.call(params.name,params.arguments,controller.signal)
    if(!controller.signal.aborted)respond(content(result))
  }catch(e){
    if(!controller.signal.aborted)respond(content(e.code?'本地文件操作失败，请检查安装与读写权限。':e.message,true))
  }finally{running.delete(id)}
}
const io=readline.createInterface({input:process.stdin,crlfDelay:Infinity})
io.on('line',line=>{if(line.trim())handle(line).catch(()=>error(null,-32603,'Internal error'))})
io.on('close',()=>{for(const c of running.values())c.abort()})
