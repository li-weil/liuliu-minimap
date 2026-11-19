// 「问问遛遛」：二期 AI Agent 的常驻入口（tab 2）。
// 开关 dongaoChatEnabled 打开时，hero 下渲染 components/chat-panel 的 tab 形态；
// 关闭时保留原来的兜底卡片，不假装已经能对话。口径：.tmp/m3-contract.md §3.6。
const { dongaoChatEnabled } = require('../../utils/config');

Page({
  data: {
    chatEnabled: !!dongaoChatEnabled,
    examples: ['几点有船、怎么上岛', '岛上吃什么、住哪儿', '日落和潮汐几点'],
  },

  onExploreTap() {
    wx.switchTab({ url: '/pages/dongao/dongao' });
  },

  onShareAppMessage() {
    return {
      title: '遛遛东澳 · 岛上有一只爱带路的小猫',
      path: '/pages/dongao/dongao',
    };
  },
});
