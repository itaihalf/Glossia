import { createContext, useContext, useEffect, useState, useCallback, useRef, type ReactNode } from 'react'
import type { User, Session } from '@supabase/supabase-js'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '@/lib/supabase'
import { signOutPushDevice } from '@/lib/bitePush'
import type { UserProfile } from '@/lib/types'

interface AuthContextValue {
  user: User | null
  session: Session | null
  profile: UserProfile | null
  loading: boolean
  profileLoading: boolean
  signOut: () => Promise<void>
  refreshProfile: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [user, setUser] = useState<User | null>(null)
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<UserProfile | null>(null)
  const [loading, setLoading] = useState(true)
  const [profileLoading, setProfileLoading] = useState(false)
  const currentUserIdRef = useRef<string | null>(null)
  const userId = user?.id

  const fetchProfile = useCallback(async (authUserId: string) => {
    setProfileLoading(true)
    try {
      const { data, error } = await supabase
        .from('user_profiles')
        .select('*')
        .eq('auth_user_id', authUserId)
        .maybeSingle()

      if (error) throw error
      if (currentUserIdRef.current === authUserId) setProfile(data as UserProfile | null)
    } catch {
      if (currentUserIdRef.current === authUserId) setProfile(null)
    } finally {
      if (currentUserIdRef.current === authUserId) setProfileLoading(false)
    }
  }, [])

  const refreshProfile = useCallback(async () => {
    if (user) await fetchProfile(user.id)
  }, [user, fetchProfile])

  useEffect(() => {
    // Never await inside onAuthStateChange — doing so blocks Supabase's internal
    // auth queue. On hard reload, SIGNED_IN fires before any async work can
    // complete, causing fetchProfile to hang and loading to stay true forever.
    // Profile fetching is handled by the separate useEffect below.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, s) => {
      const nextId = s?.user.id ?? null
      // Never reuse a previous account's lesson, word or profile data.
      // Same-user token refreshes and metadata changes must not restart loading.
      if (currentUserIdRef.current !== nextId) {
        currentUserIdRef.current = nextId
        queryClient.clear()
        setProfile(null)
        setProfileLoading(!!nextId)
      }
      setSession(s)
      setUser(s?.user ?? null)
      setLoading(false)
    })

    return () => subscription.unsubscribe()
  }, [queryClient])

  // Fetch profile whenever the authenticated user changes.
  // Keeping async work out of the auth callback prevents queue stalls.
  useEffect(() => {
    if (userId) fetchProfile(userId)
  }, [userId, fetchProfile])

  const signOut = async () => {
    if (session) await signOutPushDevice(session.access_token).catch(() => {})
    await supabase.auth.signOut()
    setProfile(null)
  }

  return (
    <AuthContext.Provider value={{ user, session, profile, loading, profileLoading, signOut, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
