import { Outlet } from 'react-router-dom'
import { Home, GraduationCap, BookMarked, ClipboardList, User } from 'lucide-react'
import { BottomNav } from './BottomNav'
import { TesterFeedback } from '@/components/feedback/TesterFeedback'
import type { NavItem } from './BottomNav'

const NAV_ITEMS: NavItem[] = [
  { to: '/teacher/dashboard',   icon: Home,          label: 'Home'        },
  { to: '/teacher/classes',     icon: GraduationCap, label: 'Classes'     },
  { to: '/teacher/word-lists',  icon: BookMarked,    label: 'Word Lists'  },
  { to: '/teacher/assignments', icon: ClipboardList, label: 'Assignments' },
  { to: '/teacher/profile',     icon: User,          label: 'Profile'     },
]

export function TeacherLayout() {
  return (
    <div className="relative min-h-dvh">
      <TesterFeedback>
        <main className="pb-nav">
          <Outlet />
        </main>
        <BottomNav items={NAV_ITEMS} />
      </TesterFeedback>
    </div>
  )
}
