// 「问问遛遛」：二期 AI Agent 的常驻入口。
// M3 之前这里只有空状态：不假装已经能对话，只说明将来能问什么，并把用户送回探索主流程。
// M3 落地 dongaoChat 后，本页改为复用 components/chat-panel。
Page({
  data: {
    examples: ['几点有船、怎么上岛', '岛上吃什么、住哪儿', '日落和潮汐几点'],
  },

  onExploreTap() {
    wx.switchTab({ url: '/pages/dongao/dongao' });
  },
});
