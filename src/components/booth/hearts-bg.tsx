'use client'

import { motion } from 'framer-motion'
import { Heart } from 'lucide-react'

// Hard-coded so server and client render identically (no hydration mismatch)
const HEARTS = [
  { left: '5%', size: 18, delay: 0, duration: 16, opacity: 0.14 },
  { left: '16%', size: 12, delay: 6, duration: 20, opacity: 0.1 },
  { left: '28%', size: 22, delay: 3, duration: 18, opacity: 0.12 },
  { left: '42%', size: 14, delay: 9, duration: 22, opacity: 0.09 },
  { left: '55%', size: 20, delay: 1.5, duration: 17, opacity: 0.13 },
  { left: '68%', size: 12, delay: 7, duration: 21, opacity: 0.1 },
  { left: '80%', size: 24, delay: 4, duration: 19, opacity: 0.11 },
  { left: '92%', size: 14, delay: 10, duration: 23, opacity: 0.09 },
]

export function FloatingHearts() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {HEARTS.map((heart, index) => (
        <motion.div
          key={index}
          className="absolute text-rose-400"
          style={{ left: heart.left, opacity: heart.opacity }}
          initial={{ y: '105vh' }}
          animate={{ y: '-14vh' }}
          transition={{
            duration: heart.duration,
            delay: heart.delay,
            repeat: Infinity,
            ease: 'linear',
          }}
        >
          <Heart style={{ width: heart.size, height: heart.size }} fill="currentColor" strokeWidth={0} />
        </motion.div>
      ))}
    </div>
  )
}
