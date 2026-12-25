// For the walk on the built app: writes into each element of the coworkers page which line of our code it came from. The
// development app knows that by itself, a built one does not. Only the walk puts this into the settings of its own build;
// the build for the real server never sees it.
const path = require('node:path')
const ts = require('typescript')

module.exports = function markPlaces(code) {
  const file = path.basename(this.resourcePath)
  const tree = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const adds = []
  const look = (n) => {
    // A capital letter is a component: what it draws stands in its own file.
    if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && /^[a-z]/.test(n.tagName.getText(tree))) {
      const at = tree.getLineAndCharacterOfPosition(n.getStart(tree))
      adds.push([n.tagName.getEnd(), ` data-walk-at="${file}:${at.line + 1}:${at.character + 1}"`])
    }
    ts.forEachChild(n, look)
  }
  look(tree)
  return adds.sort((a, b) => b[0] - a[0]).reduce((text, [at, add]) => text.slice(0, at) + add + text.slice(at), code)
}
