async function activeTabId() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab.id;
}

document.getElementById('full').addEventListener('click', async () => {
  chrome.runtime.sendMessage({ action: 'captureFullPage', tabId: await activeTabId() });
  window.close();
});

document.getElementById('pick').addEventListener('click', async () => {
  chrome.runtime.sendMessage({ action: 'startPicking', tabId: await activeTabId() });
  window.close();
});
