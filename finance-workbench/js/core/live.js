// 临时占位：由服务器模块的正式实现替换。
export const live = {
  available: async () => false,
  loadStore: async () => null,
  saveStore: async () => {},
  ai: async () => { throw new Error('没有连接本机服务器'); },
};
