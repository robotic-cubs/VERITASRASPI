import React from 'react';

export default function PublicLegalPage({ page }) {
  const privacy = page === 'privacy';
  return <main id="main"><div className="pg"><div className="prose">
    <h1>{privacy ? 'Privacy Policy' : 'Terms and Conditions'}</h1>
    <div className="note info">{privacy
      ? 'This is a plain-language summary of how the VERITAS system handles personal data, written from how the system works. The VERITAS team should have it reviewed before public launch.'
      : 'These terms describe how the VERITAS portal is intended to be used. The VERITAS team should have them reviewed before public launch.'}</div>
    {privacy ? <>
      <h2>What we collect</h2><ul><li>Account details: email, mobile number, name, date of birth and address.</li><li>Driver details: license number, type and expiry. The license number is never shown in full after sign-up.</li><li>Vehicle details you submit: plate, type, make, model, year, color, OR and CR numbers, registration expiry.</li><li>Records created by the system: camera detections of plates, violations confirmed by staff, payments, disputes, and an audit log of staff decisions.</li></ul>
      <h2>How it is used</h2><ul><li>To let staff verify that you own a vehicle, and to show you the confirmed violations of vehicles verified as yours.</li><li>To send verification and password-reset codes to your email or mobile number.</li><li>To record which staff member made each decision, and when.</li></ul>
      <h2>Who can see it</h2><p>You can see only your own vehicles, violations and payments. Authorised VERITAS administrators can see the details needed to verify registrations and handle violations, payments and disputes.</p>
      <h2>Security</h2><p>Passwords are stored in hashed form. Sign-ins expire automatically after 6 hours, and you can sign out of this device or of all devices.</p>
      <h2>Closing your account</h2><p>You can close your account from Profile &amp; Settings once you have no unpaid, pending or disputed penalties. Closing erases your license number, date of birth and address and ends your vehicle links.</p>
      <h2>Questions</h2><p>No public contact address has been published yet. Please use the contact details given to you by the VERITAS team.</p>
    </> : <>
      <h2>Your account</h2><ul><li>Give accurate information. Registrations with false or mismatched details can be rejected.</li><li>Keep your password private. You are responsible for activity under your account.</li></ul>
      <h2>Vehicle registration and verification</h2><ul><li>Submitting a registration does not make it valid. A vehicle is linked to your account only after VERITAS staff verify it.</li><li>Staff may reject a registration. A rejection includes a reason you can see in your account.</li><li>Only one verified owner can be linked to a plate at a time.</li></ul>
      <h2>Violations, payments and disputes</h2><ul><li>A violation is shown to you only after staff confirm it and only for a vehicle verified as yours.</li><li>You may dispute a violation. Payment is paused while a dispute is open.</li><li>Online payment is available only where the payment gateway has been set up.</li></ul>
      <h2>Administrator access</h2><p>Administrator areas are for authorised staff only. Attempts to access them without authorisation are not permitted.</p>
    </>}
  </div></div></main>;
}
