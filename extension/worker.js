async function openPanel() {
  const url = chrome.runtime.getURL("panel.html")
  const [tab] = await chrome.tabs.query({url})
  if (tab) {
    await chrome.tabs.update(tab.id, {active:true})
    await chrome.windows.update(tab.windowId, {focused:true})
  } else {
    await chrome.tabs.create({url})
  }
}
chrome.action.onClicked.addListener(openPanel)
chrome.runtime.onInstalled.addListener(event => {
  if (event.reason === "install") openPanel()
})
