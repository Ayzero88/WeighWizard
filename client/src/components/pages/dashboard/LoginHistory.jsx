import React, { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { FaArrowLeft, FaSearch, FaSignInAlt } from 'react-icons/fa';
import { BaseUrl } from '../../reuse/BaseUrl';

const LoginHistory = ({ setDetails, showAlert }) => {
  const [rows, setRows] = useState([]);
  const [date, setDate] = useState('');
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (params = {}) => {
    try {
      setLoading(true);
      const res = await axios.get(`${BaseUrl}/users/logins`, { params });
      setRows(res.data || []);
    } catch (e) {
      showAlert(e.response?.data?.message || 'Login history could not load.', 'error');
    } finally { setLoading(false); }
  }, [showAlert]);

  useEffect(() => { load(); }, [load]);
  const search = () => load({ date: date || undefined, month: month || undefined, year: year || undefined });
  const clear = () => { setDate(''); setMonth(''); setYear(''); load(); };

  return (
    <div className='login-history'>
      <button type='button' className='login-back' onClick={() => setDetails({ table: true })}><FaArrowLeft /> Back</button>
      <h2><FaSignInAlt /> User Logins</h2>
      <p className='login-sub'>Who signed in, and when. Search by a day, a month, or a year.</p>
      <div className='login-search'>
        <label>Day<input type='date' value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label>Month<input type='month' value={month} onChange={(e) => setMonth(e.target.value)} /></label>
        <label>Year<input type='number' min='2000' max='2100' placeholder='2026' value={year} onChange={(e) => setYear(e.target.value)} /></label>
        <button type='button' onClick={search}><FaSearch /> Search</button>
        <button type='button' className='ghost' onClick={clear}>Clear</button>
      </div>
      {loading ? <p>Loading logins...</p> : rows.length === 0 ? <p className='login-empty'>No logins found for that search.</p> : (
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
