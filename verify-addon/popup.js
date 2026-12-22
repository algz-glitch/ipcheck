(() => {
  'use strict';
  const platforms = [
    'ChatGPT', 'Claude', 'Gemini', 'Netflix', 'YouTube Premium', 'Spotify'
  ];
  const chat = '请先登录并打开对话。开始后，点网页上的发送按钮发一条新消息，等新回复生成完毕。键盘发送、历史消息或瞬间完成的回复无法核验。';
  const guides = [
    chat, chat, chat,
    '请在 /watch/ 正片播放页退出全屏。保持画面可见，以正常速度连续播放至少 8 秒，勿拖动进度条。短片和预览无法核验。',
    '请先打开 YouTube 的“购买内容和会员资格”页并展开会员卡片。只核验该卡片上明确显示有效的 YouTube Premium 会员。',
    '请使用网页版播放完整歌曲，先播放到 1 分钟后，再连续播放至少 8 秒。试听、广告及无法核对媒体进度的播放器均无法确认。'
  ];
  const confirmations = [
    '观察到新回复生成并完成。', '观察到新回复生成并完成。', '观察到新回复生成并完成。',
    '观察到正片播放器连续播放。', '会员卡片显示 YouTube Premium 有效。', '观察到完整曲目的播放进度持续推进。'
  ];
  const reasons = {
    send: '请在网页中点发送按钮。',
    reply: '正在等待新回复增长和完成。',
    playing: '正在检查可见播放器的连续播放进度。',
    membership: '正在检查会员卡片上的产品与有效状态。',
    path: '当前页面不符合上方说明，请进入指定页面后重试。',
    cancelled: '本轮观察已结束，没有生成核验码。',
    hidden: '标签页已隐藏，请保持页面可见并重新核验。',
    interrupted: '本次生成被中断或出现错误，无法确认完成。',
    timeout: '45 秒内未发现足够证据。页面版本、语言或操作方式均可能影响识别。',
    expired: '核验码已过期，请重新核验。',
    unavailable: '无法在当前页面读取必要的状态。'
  };
  const el = id => document.getElementById(id);
  const action = el('action');
  let target, timer, request = 0;

  function unsupported(guide) {
    el('platform').textContent = '请打开支持的网页';
    el('guide').textContent = guide;
    el('result').hidden = action.hidden = el('how').hidden = true;
    el('code').value = '';
  }

  function render(row) {
    const index = row?.index;
    if (!Number.isInteger(index) || !platforms[index]) {
      unsupported('在已登录的 ' + platforms.join('、') + ' 网页中打开此扩展。');
      return;
    }
    const running = row.state === 'running';
    const success = row.state === 'ok' && Number.isSafeInteger(row.at) && row.at > 0;
    el('platform').textContent = platforms[index];
    el('guide').textContent = guides[index];
    el('result').hidden = row.state === 'idle';
    el('result').dataset.state = row.state;
    el('outcome').textContent = success ? '本次核验通过' : running ? '核验中 · 剩余 ' + row.seconds + ' 秒' :
      row.reason === 'cancelled' ? '已取消' : '未确认';
    el('detail').textContent = success ? confirmations[index] + ' 请在 15 分钟内复制并粘贴到 IPCheck。' :
      reasons[row.reason] || '当前证据不足。';
    el('codeBox').hidden = !success;
    el('code').value = success ? 'IC1-' + index + '-' + row.at + '-OK' : '';
    el('copy').textContent = '复制';
    action.hidden = false;
    action.dataset.cancel = running ? 'yes' : 'no';
    action.textContent = running ? '取消核验' : row.state === 'idle' ? '开始核验' : '重新核验';
    el('how').hidden = success;
    if (running) timer = setTimeout(() => update('read'), 750);
    if (success) timer = setTimeout(() => update('read'), Math.max(1, (row.at + 900) * 1000 - Date.now()));
  }

  async function update(command) {
    clearTimeout(timer);
    const current = ++request;
    if (command !== 'read') action.disabled = true;
    try {
      const [reply] = await chrome.scripting.executeScript({
        target, world: 'ISOLATED',
        func: op => globalThis.__ipcheckLocalV1?.(op), args: [command]
      });
      if (request === current) render(reply?.result);
    } catch {
      if (request === current) unsupported('页面已更换或不允许核验。请在目标网页重新打开扩展。');
    } finally {
      if (request === current) action.disabled = false;
    }
  }
  action.addEventListener('click', () => update(action.dataset.cancel === 'yes' ? 'cancel' : 'start'));
  el('copy').addEventListener('click', async () => {
    const input = el('code');
    if (!input.value) return;
    try {
      await navigator.clipboard.writeText(input.value);
      el('copy').textContent = '已复制';
    } catch {
      input.select();
      el('copy').textContent = '请手动复制';
    }
  });

  (async () => {
    try {
      const [{ id: tabId }] = await chrome.tabs.query({ active: true, currentWindow: true });
      // Attach to one document. Reopening the popup only reads the local result.
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [0] }, world: 'ISOLATED', files: ['probe.js']
      });
      target = { tabId, documentIds: [frame.documentId] };
      await update('read');
    } catch {
      unsupported('扩展只能核验已授权的普通网页，请先打开目标平台。');
    }
  })();
})();
