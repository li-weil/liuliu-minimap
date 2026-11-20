module.exports = {
  // 默认走 DeepSeek，与 dongaoGenerate / generateTheme 使用同一套环境变量。
  // 密钥不写进仓库，部署后在云函数环境变量里配置 DEEPSEEK_API_KEY。
  apiKey: '',

  // DeepSeek OpenAI 兼容地址
  baseUrl: 'https://api.deepseek.com',

  // 与主题生成同款文本模型
  model: 'deepseek-flash',

  // 单次 HTTP 请求超时；云函数自身的响应时间上限还要在云端控制台调高（建议 30s-60s）。
  timeoutMs: 60000,
};
