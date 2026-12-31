export function dateAndTime(at: number): string {
  return new Date(at).toISOString().slice(0, 'YYYY-MM-DDTHH:MM'.length).replace('T', ' ');
}

export function timeOf(at: number, startedAt: number): string {
  const [startDay] = dateAndTime(startedAt).split(' ');
  const [day, time] = dateAndTime(at).split(' ');
  return day === startDay ? time : `${day} ${time}`;
}

export function dayAndTime(at: number): string {
  const day = new Date(at).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const [, time] = dateAndTime(at).split(' ');
  return `${day}, ${time} UTC`;
}
