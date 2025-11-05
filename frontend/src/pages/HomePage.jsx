import React from 'react';
import { Link } from 'react-router-dom';

function HomePage() {
  return (
    <div className="container mx-auto p-6">
      <h1 className="text-3xl font-bold mb-4">Welcome to the App</h1>
      <p className="mb-6">This is the Home page.</p>
      <Link to="/dashboard" className="text-blue-600 underline">Go to Dashboard</Link>
    </div>
  );
}

export default HomePage;