// Runs in Chrome's isolated world, only in the selected top-level document.
async function musePage(action, target, prompt = "", key = "") {
  const valid = () => location.origin + location.pathname.replace(/\/$/, "") === target
  if (!valid()) return {error:"会话地址已变化，请重新打开指定会话。"}
  const visible = e => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden" && !e.closest('[hidden],[inert],[aria-hidden="true"]')
  const all = (q, root=document) => Array.from(root.querySelectorAll(q)).filter(visible)
  const clean = s => s.replace(/\r\n?/g,"\n").replace(/\u200b/g,"").trim()
  const editors = all('textarea,[contenteditable="true"],[contenteditable="plaintext-only"]')
    .filter(e => !e.disabled && !e.readOnly && !e.closest('[role=search],[role=dialog],nav,aside') &&
      e.getAttribute("aria-disabled") !== "true" &&
      !/search|filter|搜索|查找/i.test([e.placeholder,e.getAttribute("aria-label"),e.getAttribute("data-placeholder")].join(" ")))
    .filter(e => !e.parentElement?.closest('[contenteditable="true"]'))
  const editor = editors.length === 1 ? editors[0] : null
  const isText = editor?.tagName === "TEXTAREA"
  const read = () => clean(isText ? editor.value : editor.innerText)
  const blocked = () => all('dialog[open],[role=dialog][aria-modal=true],input[type=password]').length > 0
  const sendControl = () => {
    const label = b => [b.getAttribute("aria-label"), b.title,b.innerText, b.getAttribute("data-testid")]
      .some(s => s && /^(?:send(?:[-_ ](?:message|prompt|button|chat)){0,3}|(?:chat[-_])?send[-_]btn|发送(?:消息|信息|提示词)?|傳送(?:訊息)?)(?:\s*[\(（].*[\)）])?$/i.test(s.trim()))
    let group = editor.parentElement
    for (let i=0;group && i<7 && group!==document.body;i++,group=group.parentElement) {
      const buttons=all('button,[role=button]',group).filter(label)
      if(buttons.length) return buttons.length===1 ? buttons[0] : null
      if(group.tagName==="FORM") break
    }
    return null
  }
  // Local element identifiers allow comparisons without saving media URLs.
  const memory = globalThis.__museVideoState ||= {ids:new WeakMap(),doc:crypto.randomUUID()}
  const media = []
  for (const node of all('video,a[href]')) {
    if (node.closest('nav,aside,header')) continue
    const video = node.tagName === "VIDEO"
    if(!video && node.querySelector("video")) continue
    const url = video ? node.currentSrc || node.src || node.querySelector("source[src]")?.src : node.href
    if(!url || !/^(https:\/\/|blob:https:\/\/muse\.ai\/)/i.test(url)) continue
    if(!video && !/\.(mp4|webm|mov|m4v)([?#]|$)/i.test(url)) continue
    if(video && (node.getBoundingClientRect().width<100 || node.getBoundingClientRect().height<70)) continue
    if (media.some(v=>v.url===url)) continue
    let entry = memory.ids.get(node)
    if(!entry || entry.url!==url) {
      entry = {id:crypto.randomUUID(),url}
      memory.ids.set(node,entry)
    }
    media.push({...entry,node})
  }
  if(action==="download") {
    const item=media.find(v=>v.id===key)
    if(!item) return {error:"视频已变化，请重新检查后下载。"}
    if (/\.m3u8|\.mpd(?:[?#]|$)/i.test(item.url)) return {error:"请使用 Muse 自带的下载按钮保存流式视频。"}
    if(item.url.startsWith("blob:")) {
      const a = document.createElement("a")
      a.href=item.url
      a.download="Muse-"+Date.now()+".mp4"
      a.click()
      return {blob:true}
    }
    return {url:item.url}
  }
  if(action==="inspect") return {
    doc:memory.doc,
    playable:media.filter(v=>v.node.tagName==="VIDEO"&&v.node.readyState>=1&&v.node.videoWidth>0).map(v=>v.id),
    state: blocked() ? "dialog" : editor ? "ready" : editors.length ? "multiple" : "missing",
    occupied: !!editor && !!read(),
    media: media.map(v=>v.id)
  }
  if(!["fill","send","direct"].includes(action) || !prompt || !editor || blocked()) return {error:"无法安全定位唯一输入框，请在 Muse 中检查。"}
  if(action==="direct" && (memory.doc!==key || read())) return {error:"页面已变化或已有草稿，未发送。"}
  if(read() && read()!==clean(prompt)) return {error:"Muse 中已有其他草稿，请先处理，助手不会覆盖。"}
  if(!read()) {
    editor.focus({preventScroll:true})
    if(isText) {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(editor,prompt)
      editor.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText",data:prompt}))
    } else {
      document.execCommand("insertText",false,prompt)
    }
  }
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  await wait(320)
  const matches = () => valid() && editor.isConnected && visible(editor) && !blocked() && read()===clean(prompt)
  if(!matches()) return {error:"输入内容未通过核对，未点击发送。请检查 Muse 页面。"}
  if(action==="fill") return {filled:true}
  const btn=sendControl()
  if(!btn || btn.disabled || btn.getAttribute("aria-disabled")==="true" || !matches())
    return {error:"未找到唯一可用的发送按钮。已填入，请在 Muse 核对后手动发送。"}
  btn.click()
  await wait(650)
  return {clicked:true,cleared:!!(editor.isConnected && !read())}
}
