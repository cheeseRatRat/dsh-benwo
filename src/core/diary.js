/**
 * 日记标题（2026-12-03，阿渝提的）。
 *
 * 以前新建日记的标题就是日期——文件名是日期、标题也是日期，面板上「日期 / 日期」摆两遍，
 * 翻起来也没法靠标题认人。
 *
 * 现在：标题写成那天的主线，最多 24 个字，不写日期。
 * 没给标题时，从正文里找第一句「像话」的——跳过时间戳、#、日期这些壳。
 */
export const TITLE_MAX = 24

const stripShell = (line) =>
  String(line || '')
    .replace(/^[-*·#>\s]+/, '')
    .replace(/^\d{1,2}:\d{2}\s*/, '')
    .replace(/^#+\s*/, '')
    .replace(/^\d{4}-\d{2}-\d{2}\s*[·:：-]?\s*/, '')
    .replace(/^(title|summary)\s*[:：]\s*/i, '')
    .replace(/\*\*/g, '')
    .trim()

/** 从正文里取一个像标题的句子：第一句「像话」的话，去掉壳，截到 24 字。 */
export function deriveTitle(body = '') {
  const lines = String(body || '')
    .split(/\r?\n/)
    .map(stripShell)
    .filter(Boolean)
  const first = lines[0] || ''
  if (!first) return ''
  const sentence = first.split(/[。！？!?；;]/)[0].trim() || first
  return [...sentence].slice(0, TITLE_MAX).join('')
}
