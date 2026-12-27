-- Apply after bites.sql. Each ID is a permanent position in the learner's bitset.
-- Keep IDs stable across languages and revisions. Never recycle a retired ID.
-- Reapplying the seed preserves editorial changes and deactivated items.
insert into public.bites (id, kind, interests, content, source_name, source_url)
values
  (1, 'fact', array['animals', 'science'],
   'An octopus has three hearts. Two pump blood past its gills to collect oxygen. The third sends the blood around its body.',
   'Natural History Museum', 'https://www.nhm.ac.uk/discover/octopuses-keep-surprising-us-here-are-eight-examples-how.html'),

  (2, 'fact', array['sports', 'school', 'history'],
   'The first basketball hoops were peach baskets. In 1891, James Naismith hung one at each end of a school gym. After each score, someone had to take the ball out.',
   'Springfield College', 'https://springfield.edu/about/birthplace-of-basketball'),

  (3, 'fact', array['music', 'math', 'technology'],
   'Some pianos have 97 keys instead of the usual 88. The nine extra keys play very low notes. Even when nobody presses them, their strings can vibrate and make other notes sound richer.',
   'Yamaha', 'https://usa.yamaha.com/musical-instruments/pianos/explore/musical-instrument-guide/piano/trivia/trivia007.html'),

  (4, 'fact', array['technology', 'work', 'history'],
   'In 1947, a team at Harvard found a real bug inside a computer. A moth was stuck between two electrical contacts. The team taped it into the computer logbook.',
   'Computer History Museum', 'https://www.computerhistory.org/tdih/September/09/'),

  (5, 'fact', array['mythology', 'fantasy', 'animals'],
   'In medieval Europe, some sellers passed off whale teeth as unicorn horns. The long, pointed teeth came from narwhals, whales that live in the Arctic.',
   'American Museum of Natural History', 'https://www.amnh.org/explore/ology/anthropology/whats-this-mythic-creatures'),

  (6, 'fact', array['cars', 'sports', 'math'],
   'The first 24 Hours of Le Mans race had twice as many drivers as cars. In 1923, two drivers shared each of the 33 cars. That made 66 drivers in all.',
   '24 Hours of Le Mans', 'https://www.24h-lemans.com/en/news/driver-lineups-1-2-or-3-13187'),

  (7, 'fact', array['relationships', 'music', 'animals'],
   'Siamangs are apes that sing in pairs. Their duets help them grow closer and defend their territory. A pouch in each throat fills with air so the song can travel for miles.',
   'Smithsonian National Zoo', 'https://nationalzoo.si.edu/animals/news/get-know-our-gibbons'),

  (8, 'fact', array['science', 'math'],
   'Venus travels all the way around the Sun before it finishes one full turn on its axis. The trip around the Sun takes 225 Earth days. One spin takes 243.',
   'NASA', 'https://science.nasa.gov/venus/venus-facts/'),

  (9, 'fact', array['hiking', 'travel'],
   'Hikers on the Appalachian Trail follow a series of white rectangles. Each painted mark is just two inches wide and six inches tall. Hikers call these signs blazes.',
   'Appalachian Trail Conservancy', 'https://appalachiantrail.org/experience/hike-the-trail/essential-skills/navigation-tools/'),

  (10, 'fact', array['daily_life', 'technology', 'travel'],
   'Astronauts on the International Space Station can see 16 sunrises in 24 hours. The station circles Earth 16 times in that period, passing through a sunset on every trip too.',
   'NASA', 'https://www.nasa.gov/image-article/good-morning-earth/'),

  (11, 'fact', array['cars', 'work', 'technology'],
   'A Ford Model T once took about twelve and a half hours to build. By 1914, a moving assembly line had cut that time to just 93 minutes.',
   'The Henry Ford', 'https://askus.thehenryford.org/K12/faq/433848'),

  (12, 'fact', array['movies', 'comedy', 'history'],
   'In a comedy from 1895, a boy steps on a garden hose to stop the water. Just as the gardener looks inside, the boy lifts his foot. The gardener gets a face full of water.',
   'Catalogue Lumière', 'https://catalogue-lumiere.com/arroseur-et-arrose-i/'),

  (13, 'fact', array['mythology', 'fantasy'],
   'In Greek myth, a winged horse made a spring appear on a mountain. When Pegasus struck the ground with his hooves, water flowed out. Poets looked to this spring for inspiration.',
   'The Metropolitan Museum of Art', 'https://www.metmuseum.org/art/collection/search/195356'),

  (14, 'fact', array['travel', 'hiking', 'work'],
   'Mail travels by mule to the village of Supai in the Grand Canyon. The trip down the trail takes about three hours. The climb back up takes about five.',
   'U.S. Postal Service', 'https://facts.usps.com/8-mile-mule-train-delivery/'),

  (15, 'fact', array['food', 'science'],
   'The seeds used to make chocolate grow in pods that can sprout directly from a tree trunk. Inside each cacao pod, soft white pulp surrounds rows of seeds.',
   'U.S. Botanic Garden', 'https://www.usbg.gov/take-5-winter-us-botanic-garden'),

  (16, 'fact', array['school', 'history'],
   'In ancient Babylonia, students practiced writing on clay tablets small enough to fit in one hand. A teacher wrote a sign on one side. The student copied it on the other.',
   'The Metropolitan Museum of Art', 'https://www.metmuseum.org/art/collection/search/321878'),

  (17, 'fact', array['food', 'science', 'daily_life'],
   'The pop you hear when making popcorn comes from escaping steam. Scientists matched sound recordings with slow-motion video to find out what made the noise.',
   'Smithsonian Magazine', 'https://www.smithsonianmag.com/smart-news/last-make-perfect-popcorn-science-180954218/'),

  (18, 'fact', array['relationships', 'comedy'],
   'Can you hear friendship in a laugh? In one study, people listened to pairs laughing together. They guessed correctly 61 percent of the time whether the two were friends or strangers.',
   'UCLA', 'https://newsroom.ucla.edu/releases/friends-or-not-laughter-reveal-friendship-status-ucla-study'),

  (19, 'fact', array['daily_life', 'math'],
   'February had 29 days in 2000 but only 28 in 1900. In the Gregorian calendar, a year ending in two zeros gets an extra day only if you can divide it evenly by 400.',
   'U.S. Naval Observatory', 'https://aa.usno.navy.mil/faq/leap_years'),

  (20, 'fact', array['movies', 'work', 'animals'],
   'The artists who drew the deer in the film Bambi had live animals as models. The animals came to the studio so the artists could watch how they moved and sketch them in action.',
   'The Walt Disney Family Museum', 'https://www.waltdisney.org/blog/event-recap-animating-deer-jb-kaufman')
on conflict (id) do nothing;
