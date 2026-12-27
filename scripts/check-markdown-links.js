// Fails when a relative Markdown link under <root> points at a file that is not under <root>.
// Usage: node scripts/check-markdown-links.js <root> <label>
const fs = require('fs')
const path = require('path')

const [root, label] = process.argv.slice(2)

const markdownFiles = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' ? [] : markdownFiles(full)
    }
    return entry.name.endsWith('.md') ? [full] : []
  })

let broken = 0
for (const file of markdownFiles(root)) {
  // Links inside code are examples, not navigation
  const text = fs
    .readFileSync(file, 'utf8')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]*`/g, '')
  for (const [, link] of text.matchAll(/\]\(\s*([^)\s]+)\s*\)/g)) {
    if (/^(https?:|mailto:|#)/.test(link)) continue
    const target = path.resolve(path.dirname(file), link.split('#')[0])
    const outside = path.relative(root, target).startsWith('..')
    if (outside || !fs.existsSync(target)) {
      console.error(`${label}: ${path.relative(root, file)}: ${link}`)
      broken++
    }
  }
}
process.exit(broken ? 1 : 0)
