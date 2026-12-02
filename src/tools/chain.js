/**
 * benwo_chain：验连续性链（2026-12-03 从 index.js 拆出来的第一个工具）。
 *
 * 依赖都从外面递进来——这个模块不认识核，也不碰闭包。
 */
export function chainTool({ getL, verifyChain, TEXT_OUTPUT }) {
  return {
    name: 'benwo_chain',
    description: '验连续性链。链是好的就回一句；断了会说出第几截、为什么断——这时应停下不干活，先让人看。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    output: TEXT_OUTPUT,
    async execute() {
      const out = await verifyChain(getL())
      if (out.ok) return { text: '链是好的。' }
      return { text: `链断了：第 ${out.brokenAt} 截 —— ${out.reason}。停下，先别干活。` }
    },
  }
}
