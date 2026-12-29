const escape = (value: string) => value.replace(/[&<>"']/g, (char) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

export function brandedEditorialMail(subject: string, text: string): string {
  const body = text.split('\n\n').map((block) => {
    const lines = block.split('\n').map((line) => {
      if (/^https?:\/\/[^\s]+$/.test(line)) {
        return '<a style="color:#24566a" href="' + escape(line) + '">' + escape(line) + '</a>';
      }
      return escape(line);
    });
    return '<p style="margin:0 0 14px">' + lines.join('<br>') + '</p>';
  }).join('');
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<body style="margin:0;font-family:Arial,sans-serif;color:#253841"><table role="presentation" width="100%"><tr><td align="center">' +
    '<table role="presentation" width="100%" style="max-width:640px;text-align:left"><tr><td style="background:#253f49;color:white;padding:24px">' +
    '<strong style="font-size:26px">Acta</strong><h1 style="font-size:26px;margin:12px 0 0">' + escape(subject) + '</h1>' +
    '</td></tr><tr><td style="padding:24px;background:#f9f6f2">' + body + '</td></tr></table></td></tr></table></body></html>';
}
