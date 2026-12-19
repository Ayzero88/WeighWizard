import React, { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { FaArrowLeft, FaSearch, FaSignInAlt } from 'react-icons/fa';
import { BaseUrl } from '../../reuse/BaseUrl';

const LoginHistory = ({ setDetails, showAlert }) => {
  const [rows, setRows] = useState([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState('');
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (params = {}) => {
    try {
      setLoading(true);
      const res = await axios.get(`${BaseUrl}/users/logins`, { params });
      setRows(Array.isArray(res.data) ? res.data : []);
      setError('');
    } catch (e) {
      setRows([]);
      const status = e?.response?.status;
      setError(status
        ? `Login history could not load (error ${status}). Sign in as admin or superadmin, then search again.`
        : 'Login history could not load. Check the server is running, then search again.');
    } finally { setLoading(false); }
  }, [showAlert]);

  useEffect(() => { load(); }, [load]);
  const search = () => load({ from: from || undefined, to: to || undefined, month: month || undefined, year: year || undefined });
  const clear = () => { setFrom(''); setTo(''); setMonth(''); setYear(''); load(); };

  return (
    <div className='login-history'>
      <button type='button' className='login-back' onClick={() => setDetails({ table: true })}><FaArrowLeft /> Back</button>
      <h2><FaSignInAlt /> User Logins</h2>
      <p className='login-sub'>Who signed in, and when. Search by a day, a month, or a year.</p>
      <div className='login-search'>
        <label>From<input type='date' value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To<input type='date' value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label>Month<input type='month' value={month} onChange={(e) => setMonth(e.target.value)} /></label>
        <label>Year<input type='number' min='2000' max='2100' placeholder='2026' value={year} onChange={(e) => setYear(e.target.value)} /></label>
        <button type='button' onClick={search}><FaSearch /> Search</button>
        <button type='button' className='ghost' onClick={clear}>Clear</button>
      </div>
      {error && <p className='login-error'>{error}</p>}
      {loading ? <p>Loading logins...</p> : rows.length === 0 ? (error ? null : <p className='login-empty'>No logins found for that search.</p>) : (
        <table className='login-table'>
          <thead><tr><th>Login name</th><th>Date</th><th>Time</th></tr></thead>
          <tbody>
            {rows.map((r, i) => {
              const d = new Date(r.timestamp);
              return <tr key={`${r.username}-${r.timestamp}-${i}`}><td>{r.username}</td><td>{d.toLocaleDateString()}</td><td>{d.toLocaleTimeString()}</td></tr>;
            })}
          </tbody>
        </table>
      )}
    </div>
  );
};
export default LoginHistory;
