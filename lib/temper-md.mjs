const field = (text, name) => text.match(new RegExp(`^\\s*(?:-\\s*)?${name}:\\s*(.*)$`, 'm'))?.[1].trim() ?? null;

export const gatesValue = (text) => field(text, 'Gates');

// The commands of a Gates: value, split on exactly "; ". `none` or empty is no commands.
export const gateCommands = (value) => (value === '' || value === 'none' ? [] : value.split('; ').map((c) => c.trim()).filter(Boolean));
