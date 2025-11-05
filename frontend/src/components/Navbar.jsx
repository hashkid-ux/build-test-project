import React from 'react';
import { NavLink } from 'react-router-dom';

function Navbar() {
  return (
    <nav className="bg-gray-800 text-white p-4">
      <div className="container mx-auto flex justify-between items-center">
        <div className="text-xl font-bold">
          MyApp
        </div>
        <div className="space-x-4">
          <NavLink to="/" className={({ isActive }) => isActive ? 'underline' : ''}>Home</NavLink>
          <NavLink to="/dashboard" className={({ isActive }) => isActive ? 'underline' : ''}>Dashboard</NavLink>
        </div>
      </div>
    </nav>
  );
}

export default Navbar;