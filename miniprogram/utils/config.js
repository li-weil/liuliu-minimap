module.exports = {
  cloudEnvId: 'cloud1-2gdui7md5af99e5c',
  apiBaseUrl: '',
  apiPrefix: '/api/v1',
  requestTimeout: 15000,
  amapKey: '54680548c8f450cb7f025ea73d6a4b75',
  brandFontBaseUrl: 'https://cloud1-2gdui7md5af99e5c-1418723303.tcloudbaseapp.com/fonts',
  privacyBypassForDev: true,
  debugGenerationPanel: false,
  // 东澳岛首访 4 题问卷；关掉后直接按通用画像推荐（画像读取逻辑保留）。
  dongaoProfileEnabled: true,
  // 岛外「上岛前预览」入口；审核员与岛外用户唯一能看到内容的路径，默认必须开。
  dongaoPreviewEnabled: true,
  // 东澳岛 AI 对话「遛遛」；置 0/false 时隐藏所有入口，pages/chat 保持兜底页形态。
  dongaoChatEnabled: true,
  // 小程序备案号：下来后填在这里；空串时「我的 → 关于」不渲染该行，不许在页面里写死。
  dongaoBeianNumber: '',
  useCloudWalkStorage: true,
  useCloudMediaStorage: true,
};
