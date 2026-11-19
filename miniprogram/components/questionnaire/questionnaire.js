// 首访 4 题问卷（M1）。纯展示层：题目、权重、评分全部在 utils/dongao-profile.js 里，
// 组件只负责「一题一屏 + 每题可跳过 + 整卷稍后再说」，答完把 answers / skipped 交给页面。
// 不在这里写 storage，也不在这里算分数——保证纯函数可单测。
const ADVANCE_DELAY_MS = 180;

Component({
  properties: {
    visible: {
      type: Boolean,
      value: false,
    },
    questions: {
      type: Array,
      value: [],
    },
  },

  data: {
    stepIndex: 0,
    totalCount: 0,
    currentQuestion: null,
    currentOptions: [],
    dots: [],
    answers: {},
    skipped: [],
    selectedIndex: -1,
  },

  observers: {
    visible(value) {
      if (value) {
        this.resetFlow();
      }
    },
    questions() {
      if (this.data.visible) {
        this.resetFlow();
      }
    },
  },

  lifetimes: {
    attached() {
      if (this.data.visible) {
        this.resetFlow();
      }
    },
    detached() {
      this.clearAdvanceTimer();
    },
  },

  methods: {
    resetFlow() {
      this.clearAdvanceTimer();
      this.answers = {};
      this.skipped = [];
      this.setData({
        stepIndex: 0,
        answers: {},
        skipped: [],
        selectedIndex: -1,
      });
      this.syncStep();
    },

    syncStep() {
      const questions = Array.isArray(this.data.questions) ? this.data.questions : [];
      const total = questions.length;
      const index = Math.min(this.data.stepIndex, Math.max(total - 1, 0));
      const current = total ? questions[index] : null;
      const dots = [];
      for (let i = 0; i < total; i += 1) {
        dots.push({ index: i, state: i < index ? 'done' : (i === index ? 'current' : 'todo') });
      }
      this.setData({
        totalCount: total,
        stepIndex: index,
        currentQuestion: current,
        currentOptions: current && Array.isArray(current.options) ? current.options : [],
        dots,
      });
    },

    onOptionTap(event) {
      if (this.locked) return;
      const optionIndex = Number(event.currentTarget.dataset.index);
      const question = this.data.currentQuestion;
      if (!question || !Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= this.data.currentOptions.length) {
        return;
      }
      this.locked = true;
      this.setData({ selectedIndex: optionIndex });
      this.advanceTimer = setTimeout(() => {
        this.locked = false;
        this.answers[question.id] = optionIndex;
        this.setData({ answers: { ...this.answers } });
        this.goNext();
      }, ADVANCE_DELAY_MS);
    },

    onSkipTap() {
      if (this.locked) return;
      const question = this.data.currentQuestion;
      if (!question) return;
      if (this.skipped.indexOf(question.id) < 0) {
        this.skipped.push(question.id);
        this.setData({ skipped: this.skipped.slice() });
      }
      this.goNext();
    },

    // 整卷「稍后再说」：剩下的题全部按跳过处理，不让 4 道题挡住第一次体验。
    onDismissTap() {
      if (this.locked) return;
      const questions = Array.isArray(this.data.questions) ? this.data.questions : [];
      for (let i = this.data.stepIndex; i < questions.length; i += 1) {
        const id = questions[i] && questions[i].id;
        if (id && this.skipped.indexOf(id) < 0) this.skipped.push(id);
      }
      this.setData({ skipped: this.skipped.slice() });
      this.finish();
    },

    goNext() {
      const next = this.data.stepIndex + 1;
      if (next >= this.data.totalCount) {
        this.finish();
        return;
      }
      this.setData({ stepIndex: next, selectedIndex: -1 });
      this.syncStep();
    },

    finish() {
      this.clearAdvanceTimer();
      this.triggerEvent('finish', {
        answers: { ...this.answers },
        skipped: this.skipped.slice(),
      });
    },

    clearAdvanceTimer() {
      if (this.advanceTimer) {
        clearTimeout(this.advanceTimer);
        this.advanceTimer = null;
      }
      this.locked = false;
    },

    noop() {},
  },
});
