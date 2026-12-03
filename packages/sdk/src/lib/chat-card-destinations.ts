/** External destinations opened only after the reader presses the corresponding card action. */
export function placeDestination(latitude: number, longitude: number): string {
  const coordinates = encodeURIComponent(`${latitude}, ${longitude}`);
  return `https://www.google.com/maps/search/?api=1&query=${coordinates}`;
}

export function contactDestinations(phone?: string, email?: string) {
  const number = phone?.replace(/[ ()\-.]/g, '');
  return {
    call: number && /^\+?\d+$/.test(number) ? 'tel:' + number : undefined,
    email: email ? 'mailto:' + encodeURIComponent(email).replace(/%40/g, '@') : undefined,
  };
}
