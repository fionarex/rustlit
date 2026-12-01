export const TEMPLATES = [
  {
    id: "hello",
    name: "Hello, Rustlit",
    description: "Ask for a name and say hi.",
    code: `use std::io::{self, Write};

fn main() {
    print!("What's your name? ");
    io::stdout().flush().unwrap();

    let mut name = String::new();
    io::stdin().read_line(&mut name).unwrap();

    println!("Hello, {}! Welcome to Rustlit.", name.trim());
}
`,
  },
  {
    id: "blank",
    name: "Blank",
    description: "An empty main function.",
    code: `fn main() {

}
`,
  },
  {
    id: "guessing-game",
    name: "Guessing game",
    description: "Guess a number from 1 to 100.",
    code: `use std::io::{self, Write};
use std::time::{SystemTime, UNIX_EPOCH};

fn main() {
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().subsec_nanos();
    let secret = nanos % 100 + 1;

    println!("I'm thinking of a number from 1 to 100.");
    loop {
        print!("Your guess: ");
        io::stdout().flush().unwrap();

        let mut input = String::new();
        if io::stdin().read_line(&mut input).unwrap() == 0 {
            return;
        }
        let guess: u32 = match input.trim().parse() {
            Ok(number) => number,
            Err(_) => {
                println!("Please type a number.");
                continue;
            }
        };

        if guess < secret {
            println!("Too low!");
        } else if guess > secret {
            println!("Too high!");
        } else {
            println!("You got it!");
            break;
        }
    }
}
`,
  },
  {
    id: "fizzbuzz",
    name: "FizzBuzz",
    description: "The classic loop and match exercise.",
    code: `fn main() {
    for n in 1..=30 {
        match (n % 3, n % 5) {
            (0, 0) => println!("FizzBuzz"),
            (0, _) => println!("Fizz"),
            (_, 0) => println!("Buzz"),
            _ => println!("{n}"),
        }
    }
}
`,
  },
  {
    id: "structs",
    name: "Structs and methods",
    description: "A struct with an impl block.",
    code: `struct Rectangle {
    width: u32,
    height: u32,
}

impl Rectangle {
    fn area(&self) -> u32 {
        self.width * self.height
    }
}

fn main() {
    let rect = Rectangle { width: 30, height: 50 };
    println!("The area is {} square pixels.", rect.area());
}
`,
  },
];
