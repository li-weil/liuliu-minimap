// 「问问遛遛」：二期 AI Agent 的常驻入口（tab 2）。
// M4 视觉：页面壳是 B 骨架（白底 + eyebrow + 衬线大标题），开关打开时渲染 components/chat-panel 的 tab 形态；
// 关闭时走 B 骨架的兜底段落，不假装已经能对话。口径：.tmp/m3-contract.md §3.6 / .tmp/m4-b-rules.md。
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
