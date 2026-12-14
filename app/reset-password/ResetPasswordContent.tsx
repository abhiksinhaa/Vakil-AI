'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase'

export default function ResetPasswordContent() {
  const router = useRouter()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)

  async function handleReset() {
    if (!password || !confirm) return
    if (password !== confirm) {
      setError('Passwords do not match')
      return
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters')
      return
    }
    setLoading(true)
    setError('')
    const supabase = createClient()
    const { error } = await supabase.auth.updateUser({ password })
    if (error) {
      setError(error.message)
    } else {
      setSuccess(true)
      setTimeout(() => router.push('/login'), 2000)
    }
    setLoading(false)
  }

  if (success) return (
    <div style={{
      minHeight: '100vh', background: '#f7faff',
      display: 'flex', alignItems: 'center',
      justifyContent: 'center', color: '#142d57',
      textAlign: 'center',
    }}>
      <div>
        <div style={{ fontSize: '3rem', marginBottom: '16px' }}>✅</div>
        <h2 style={{ color: '#1d5ed8' }}>Password Reset!</h2>
        <p style={{ opacity: 0.7 }}>Redirecting to login...</p>
      </div>
    </div>
  )

  return (
    <div style={{
      minHeight: '100vh', background: '#f7faff',
      display: 'flex', alignItems: 'center',
      justifyContent: 'center', padding: '24px',
    }}>
      <div style={{
        background: '#eaf2ff', border: '1px solid #d1e0f5',
        borderRadius: '16px', padding: '40px 32px',
        width: '100%', maxWidth: '420px',
      }}>
        <h1 style={{ color: '#142d57', fontSize: '1.5rem',
          fontWeight: 700, marginBottom: '8px' }}>
          Reset Password
        </h1>
        <p style={{ opacity: 0.65, fontSize: '0.9rem', 
          marginBottom: '28px', color: '#142d57' }}>
          Enter your new password below.
        </p>

        <label style={{ color: '#1d5ed8', fontSize: '0.85rem',
          display: 'block', marginBottom: '8px' }}>
          New Password
        </label>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Min 6 characters"
          style={{
            width: '100%', padding: '13px 16px',
            background: '#f7faff', border: '1px solid #d1e0f5',
            borderRadius: '10px', color: '#142d57',
            fontSize: '0.95rem', marginBottom: '16px',
            outline: 'none', boxSizing: 'border-box',
          }}
        />

        <label style={{ color: '#1d5ed8', fontSize: '0.85rem',
          display: 'block', marginBottom: '8px' }}>
          Confirm Password
        </label>
        <input
          type="password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          placeholder="Repeat new password"
          onKeyDown={(e) => e.key === 'Enter' && handleReset()}
          style={{
            width: '100%', padding: '13px 16px',
            background: '#f7faff', border: '1px solid #d1e0f5',
            borderRadius: '10px', color: '#142d57',
            fontSize: '0.95rem', marginBottom: '8px',
            outline: 'none', boxSizing: 'border-box',
          }}
        />

        {error && (
          <p style={{ color: '#ff6b6b', fontSize: '0.82rem', marginBottom: '8px' }}>
            {error}
          </p>
        )}

        <button
          onClick={handleReset}
          disabled={loading}
          style={{
            width: '100%', padding: '14px',
            background: 'linear-gradient(135deg, #1d5ed8, #3b7be0)',
            color: '#f7faff', border: 'none',
            borderRadius: '10px', fontWeight: 700,
            fontSize: '0.95rem', cursor: loading ? 'wait' : 'pointer',
            marginTop: '8px', opacity: loading ? 0.7 : 1,
          }}
        >
          {loading ? 'Resetting...' : 'Reset Password'}
        </button>
      </div>
    </div>
  )
}
