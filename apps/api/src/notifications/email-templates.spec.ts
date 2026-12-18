import { renderBusinessEmail, renderCustomerEmail, type BookingEmailView } from './email-templates';

const view: BookingEmailView = {
  business: { name: 'Glow Salon & Spa', phone: '+92 300 1234567', address: 'Gulberg III, Lahore' },
  service: { name: 'Haircut', durationMinutes: 30 },
  staffName: 'Hamza',
  customer: { name: 'Bilal Ahmed', email: 'bilal@example.com', phone: null },
  // 10:00 in Karachi (UTC+5)
  start: new Date('2027-01-04T05:00:00Z'),
  timezone: 'Asia/Karachi',
  priceMinor: 80_000,
  currency: 'PKR',
  status: 'CONFIRMED',
  payment: 'Pay at the business',
  notes: null,
  manageUrl: 'http://localhost:3000/booking/abc',
  dashboardUrl: 'http://localhost:3000/dashboard/bookings',
};

describe('booking email templates', () => {
  it('shows the local time and the manage link in a confirmation', () => {
    const email = renderCustomerEmail('confirmed', view);
    expect(email.subject).toBe('Booking confirmed: Haircut, Mon 4 Jan, 10:00 AM');
    expect(email.text).toContain('When: Monday 4 January 2027 at 10:00 AM');
    expect(email.text).toContain('Manage or cancel booking: http://localhost:3000/booking/abc');
    expect(email.html).toContain('href="http://localhost:3000/booking/abc"');
  });

  it('leaves out the manage link once the booking is cancelled', () => {
    for (const kind of ['cancelled-by-business', 'cancelled-by-customer'] as const) {
      const email = renderCustomerEmail(kind, view);
      expect(email.text).not.toContain('/booking/abc');
    }
    expect(renderCustomerEmail('cancelled-by-business', view).text).toContain('+92 300 1234567');
  });

  it('escapes names in HTML', () => {
    const email = renderCustomerEmail('reminder', {
      ...view,
      customer: { ...view.customer, name: '<script>x</script> Khan' },
    });
    expect(email.html).toContain('Glow Salon &amp; Spa');
    expect(email.html).not.toContain('<script>');
  });

  it('asks the business to confirm pending bookings and gives the customer contact', () => {
    const email = renderBusinessEmail('new-booking', { ...view, status: 'PENDING' });
    expect(email.subject).toBe('New booking request: Bilal Ahmed, Mon 4 Jan, 10:00 AM');
    expect(email.text).toContain('Contact: bilal@example.com');
    expect(email.text).toContain('Open bookings: http://localhost:3000/dashboard/bookings');
  });
});
