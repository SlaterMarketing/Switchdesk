// Running a .cmd/.bat program on Windows (an npm-installed agent like codex.cmd) has to go through
// cmd.exe, and Node's `shell: true` just joins the arguments with spaces. cmd.exe then eats the
// double quotes, and anything with a space splits in two, so an argument like
// mcp_servers.x.args=["C:\\...\\preview-mcp.js"] reaches the program as [C:\\...\\preview-mcp.js].
// This builds the command line with each argument quoted for the program's own parser and escaped
// for cmd.exe, the way cross-spawn does it.

const META = /([()\][%!^"`<>&|;, *?])/g;

// One argument: quoted by the Windows (MSVC/Node) argv rules, then every cmd.exe metacharacter,
// quotes included, escaped with ^ so cmd passes the text through as it is.
function quoteArg(arg) {
  let s = String(arg);
  s = s.replace(/(\\*)"/g, '$1$1\\"'); // backslashes before a quote double, and the quote is escaped
  s = s.replace(/(\\*)$/, '$1$1'); // trailing backslashes double so they don't escape the closing quote
  return `"${s}"`.replace(META, '^$1');
}

function commandLine(bin, args) {
  // The program's path goes in plain quotes (it holds no quotes itself), which cmd.exe reads as one
  // name even with spaces in it.
  return [`"${bin}"`, ...args.map(quoteArg)].join(' ');
}

module.exports = { quoteArg, commandLine };
