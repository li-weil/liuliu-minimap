module.exports = {
  cloudEnvId: 'cloud1-2gdui7md5af99e5c',
  apiBaseUrl: '',
  apiPrefix: '/api/v1',
  requestTimeout: 15000,
  amapKey: '54680548c8f450cb7f025ea73d6a4b75',
  brandFontBaseUrl: 'https://cloud1-2gdui7md5af99e5c-1418723303.tcloudbaseapp.com/fonts',
  // 提审/正式版必须是 false：隐私授权走严格校验（app.json 的 __usePrivacyCheck__ 已开）。
  // 开发联调需要绕过时临时改 true，改完记得切回；正式版保持 false。
  privacyBypassForDev: false,
  debugGenerationPanel: false,
  // 东澳岛首访 4 题问卷；关掉后直接按通用画像推荐（画像读取逻辑保留）。
  dongaoProfileEnabled: true,
  // 岛外「上岛前预览」入口；审核员与岛外用户唯一能看到内容的路径，默认必须开。
  dongaoPreviewEnabled: true,
  // 东澳岛 AI 对话「遛遛」：正式版上线先屏蔽（AI 类目要企业主体，拿到再开）。
  // 关闭时 record 页「问」浮标与 pages/chat 面板均不渲染，tabBar 也不含「问问遛遛」。
  // 体验版演示走 feature/dongao-island（开关为 true）单独上传，不要在这个分支上改回 true。
  dongaoChatEnabled: false,
  // 小程序备案号：下来后填在这里；空串时「我的 → 关于」不渲染该行，不许在页面里写死。
  dongaoBeianNumber: '',
  useCloudWalkStorage: true,
  useCloudMediaStorage: true,
};
