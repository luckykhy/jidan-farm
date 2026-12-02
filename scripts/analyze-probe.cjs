// 分析探测抓包：列出 script 引用与内联脚本
const d = require('../capture/community-probe.json');
for (const k of ['checkin', 'new']) {
  const h = d[k].html;
  const srcs = [...h.matchAll(/<script[^>]*src="([^"]+)"/g)].map(m => m[1]);
  console.log('====', k, 'script srcs:', JSON.stringify(srcs, null, 1));
  const inline = h.match(/<script(?![^>]*src)[^>]*>[\s\S]*?<\/script>/g) || [];
  inline.forEach((s, i2) => {
    const body = s.slice(0, 400);
    if (body.length > 60) console.log('--- inline', i2, body);
  });
  // 找 form
  const forms = h.match(/<form[\s\S]*?<\/form>/gi) || [];
  console.log(k, 'forms:', forms.length);
  forms.forEach((f, i2) => console.log('FORM', i2, f.slice(0, 800).replace(/\s+/g, ' ')));
}
