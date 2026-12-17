import moment from 'moment-timezone';

export function conflictRange({ start, end }, zone) {
  const from = moment(start).tz(zone);
  const to = moment(end).tz(zone);
  const date = from.isSame(to, 'day') ? '' : 'MMM D, ';
  const offset = from.utcOffset() === to.utcOffset() ? '' : ' z';
  const format = date + 'h:mm A' + offset;
  return `${from.format(format)}–${to.format(format)}`;
}
