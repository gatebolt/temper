// Strips the leading ISO time appendEvent puts on every events.log line.
export const unstamp = (text) => text.replace(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z /gm, '');
