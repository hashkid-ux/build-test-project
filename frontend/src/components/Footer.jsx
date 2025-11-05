import React from 'react';

function Footer() {
  const year = new Date().getFullYear();
  return (
    <footer className="bg-gray-100 p-4 mt-8">
      <div className="container mx-auto text-center text-sm text-gray-600">
        © {year} MyApp. All rights reserved.
      </div>
    </footer>
  );
}

export default Footer;